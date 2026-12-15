import { openDB } from "idb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncOperation } from "../rules";
import {
  roundCreated,
  roundTables,
  roundUpdated,
} from "../rules/round-op-test-helpers";
import {
  createRecordStorage,
  type RecordStorage,
  upgradeRecordDatabase,
} from "./browser-record-storage";
import { outboxOf, type RoundBase, recordOfStored } from "./core";
import {
  readRawStorage,
  readStoreDefinitions,
  resetIndexedDb,
  SAMPLE_DEFINITIONS,
  SAMPLE_READ_AFTER_UPGRADE,
  SAMPLE_USERS,
  seedSampleStorage,
} from "./record-storage-test-helpers";

const ROUND = "round-1";
const OTHER_ROUND = "round-2";
const USER = "user-1";
const OTHER_USER = "user-2";

// 値を名前の変更に載せた変更。保存は変更の中身を読まないので、名前で区別する。
function op(name: string, roundId = ROUND): SyncOperation {
  return roundUpdated({ eventId: `e-${name}`, roundId, changes: { name } });
}

// 取得の時点を名前で区別する写し。`keep`が偽なら完了のラウンドで、変更が残らなければ保持の規則に当たらない。
function base(name: string, keep = true): RoundBase {
  return {
    tables: roundTables({ name, status: keep ? "in_progress" : "completed" }),
  };
}

// 利用者のラウンドの組。変更は名前で表す。
async function groupOf(
  storage: RecordStorage,
  roundId = ROUND,
  userId: string | null = USER,
) {
  const group = (await storage.load(userId)).get(roundId);
  return {
    base: group?.base,
    names: group?.entries.map(({ operation }) =>
      operation.type === "round.updated" ? operation.changes.name : undefined,
    ),
    confirmed: group?.entries.map((entry) => entry.confirmedFields),
  };
}

beforeEach(() => {
  resetIndexedDb();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("記録の保存", () => {
  describe("読み込み", () => {
    it("利用者のラウンドごとの組を、変更を足した順で返し、別の利用者の行を読まない", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.append(ROUND, USER, [op("a")]);
      await storage.append(OTHER_ROUND, USER, [op("x", OTHER_ROUND)]);
      await storage.append(ROUND, OTHER_USER, [op("other")]);
      await storage.append(ROUND, USER, [op("b")]);
      await storage.commit(OTHER_ROUND, USER, base("w"), []);

      // When
      const groups = await storage.load(USER);

      // Then
      expect([...groups.keys()]).toEqual([ROUND, OTHER_ROUND]);
      expect(await groupOf(storage)).toMatchObject({
        base: undefined,
        names: ["a", "b"],
      });
      expect(await groupOf(storage, OTHER_ROUND)).toMatchObject({
        base: base("w"),
        names: ["x"],
      });
      expect(await groupOf(storage, ROUND, OTHER_USER)).toMatchObject({
        names: ["other"],
      });
    });

    it("利用者がnullなら、利用者の無い行だけを読む", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.append(ROUND, null, [op("anonymous")]);
      await storage.append(ROUND, USER, [op("mine")]);

      // When
      const anonymous = await groupOf(storage, ROUND, null);

      // Then
      expect(anonymous.names).toEqual(["anonymous"]);
    });
  });

  describe("追記", () => {
    it("1つの意図の変更を渡した順に足し、並べて呼んだ追記は呼んだ順に並ぶ", async () => {
      // Given
      const storage = createRecordStorage();

      // When
      await Promise.all([
        storage.append(ROUND, USER, [op("a"), op("b")]),
        storage.append(ROUND, USER, [op("c")]),
      ]);

      // Then
      expect((await groupOf(storage)).names).toEqual(["a", "b", "c"]);
    });

    it("1つの意図の変更のどれかが保存できなければ、その意図の変更をどれも残さない", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.append(ROUND, USER, [op("a")]);

      // When
      // 同じイベントIDの変更は、一意の索引で保存できない。
      const error = await storage
        .append(ROUND, USER, [op("b"), op("a")])
        .catch((e: unknown) => e);

      // Then
      expect((error as DOMException).name).toBe("ConstraintError");
      expect((await groupOf(storage)).names).toEqual(["a"]);
    });

    it("写しの行が無いラウンドへは、変更と同じトランザクションで写しを保存する", async () => {
      // Given
      const storage = createRecordStorage();

      // When
      await storage.append(ROUND, USER, [op("a")], base("memory"));

      // Then
      expect(await groupOf(storage)).toMatchObject({
        base: base("memory"),
        names: ["a"],
      });
    });

    it("写しの行があるラウンドでは、渡した写しで上書きせず、変更だけを保存する", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.commit(ROUND, USER, base("saved"), []);

      // When
      await storage.append(ROUND, USER, [op("a")], base("memory"));

      // Then
      expect(await groupOf(storage)).toMatchObject({
        base: base("saved"),
        names: ["a"],
      });
    });

    it("サーバーに無い(null)写しと、利用者の無い変更では、写しの行を書かない", async () => {
      // Given
      const storage = createRecordStorage();

      // When
      await storage.append(ROUND, USER, [op("a")], null);
      await storage.append(OTHER_ROUND, null, [op("b")], base("memory"));

      // Then
      expect((await groupOf(storage)).base).toBeUndefined();
      expect((await groupOf(storage, OTHER_ROUND, null)).base).toBeUndefined();
    });
  });

  describe("取得の受け入れ", () => {
    it("写しを届いた写しに置き換え、控えの変更だけを消し、ほかの変更は確定済みも未確定も残す", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.commit(ROUND, USER, base("v1"), []);
      await storage.append(ROUND, USER, [op("covered"), op("confirmed")]);
      await storage.append(ROUND, USER, [op("pending")]);
      await storage.settle(
        [
          { eventId: "e-covered", appliedFields: ["name"] },
          { eventId: "e-confirmed", appliedFields: ["name"] },
        ],
        [],
      );

      // When
      await storage.commit(ROUND, USER, base("v2"), ["e-covered"]);

      // Then
      expect(await groupOf(storage)).toEqual({
        base: base("v2"),
        names: ["confirmed", "pending"],
        confirmed: [["name"], undefined],
      });
    });

    it("保持の規則に当たらない写しは、写しの行を消す。変更が残る間は写しを残す", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.append(ROUND, USER, [op("a")]);
      await storage.append(OTHER_ROUND, USER, [op("b", OTHER_ROUND)]);

      // When
      await storage.commit(ROUND, USER, base("completed", false), ["e-a"]);
      await storage.commit(OTHER_ROUND, USER, base("completed", false), []);

      // Then
      expect((await storage.load(USER)).has(ROUND)).toBe(false);
      expect(await groupOf(storage, OTHER_ROUND)).toMatchObject({
        base: base("completed", false),
        names: ["b"],
      });
    });

    it("見つからない(null)は、写しの行を消し、控えの変更を外し、ほかの変更を残す", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.commit(ROUND, USER, base("v1"), []);
      await storage.append(ROUND, USER, [op("covered"), op("pending")]);

      // When
      await storage.commit(ROUND, USER, null, ["e-covered"]);

      // Then
      expect(await groupOf(storage)).toMatchObject({
        base: undefined,
        names: ["pending"],
      });
    });

    it("途中で失敗したら、写しも変更も変えない", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.commit(ROUND, USER, base("v1"), []);
      await storage.append(ROUND, USER, [op("covered")]);
      const before = await groupOf(storage);
      const put = IDBObjectStore.prototype.put;
      vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
        this: IDBObjectStore,
        ...args
      ) {
        if (this.name === "bases") throw new Error("bases");
        return put.apply(this, args);
      });

      // When
      const error = await storage
        .commit(ROUND, USER, base("v2"), ["e-covered"])
        .catch((e: unknown) => e);
      vi.restoreAllMocks();

      // Then
      expect((error as Error).message).toBe("bases");
      expect(await groupOf(storage)).toEqual(before);
    });
  });

  describe("送信の結果", () => {
    it("確定の印を付け(後の印が前の印を上書きする)、外す変更を消し、列に無い変更には何もしない", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.append(ROUND, USER, [op("a"), op("b"), op("c")]);
      await storage.settle([{ eventId: "e-a", appliedFields: ["name"] }], []);

      // When
      await storage.settle(
        [
          { eventId: "e-a", appliedFields: null },
          { eventId: "e-missing", appliedFields: null },
        ],
        ["e-b", "e-missing"],
      );

      // Then
      expect(await groupOf(storage)).toMatchObject({
        names: ["a", "c"],
        confirmed: [null, undefined],
      });
    });
  });

  describe("保持の終了", () => {
    it("ラウンドの写しと変更を利用者の分だけ消し、別の利用者とほかのラウンドを残す", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.commit(ROUND, USER, base("v1"), []);
      await storage.append(ROUND, USER, [op("a")]);
      await storage.commit(ROUND, OTHER_USER, base("v1"), []);
      await storage.append(ROUND, OTHER_USER, [op("other")]);
      await storage.append(OTHER_ROUND, USER, [op("b", OTHER_ROUND)]);

      // When
      await storage.drop(ROUND, USER);

      // Then
      expect([...(await storage.load(USER)).keys()]).toEqual([OTHER_ROUND]);
      expect(await groupOf(storage, ROUND, OTHER_USER)).toMatchObject({
        base: base("v1"),
        names: ["other"],
      });
    });
  });

  describe("退会の消去", () => {
    it("利用者の写しと変更を全てのラウンドから消し、別の利用者と利用者の無い行を残す", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.commit(ROUND, USER, base("v1"), []);
      await storage.append(ROUND, USER, [op("a")]);
      await storage.append(OTHER_ROUND, USER, [op("b", OTHER_ROUND)]);
      await storage.commit(ROUND, OTHER_USER, base("v1"), []);
      await storage.append(ROUND, null, [op("anonymous")]);

      // When
      await storage.erase(USER);

      // Then
      expect((await storage.load(USER)).size).toBe(0);
      expect((await groupOf(storage, ROUND, OTHER_USER)).base).toEqual(
        base("v1"),
      );
      expect((await groupOf(storage, ROUND, null)).names).toEqual([
        "anonymous",
      ]);
    });

    it("写しの消去が失敗したら、全て取り消し、変更と写しの一部だけが消えた状態にしない", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.append(ROUND, USER, [op("a")]);
      await storage.commit(ROUND, USER, base("v1"), []);
      const before = await storage.load(USER);
      const remove = IDBObjectStore.prototype.delete;
      vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (
        this: IDBObjectStore,
        query,
      ) {
        if (this.name === "bases") throw new Error("bases");
        return remove.call(this, query);
      });

      // When
      const error = await storage.erase(USER).catch((e: unknown) => e);
      vi.restoreAllMocks();

      // Then
      expect((error as Error).message).toBe("bases");
      expect(await storage.load(USER)).toEqual(before);
    });
  });

  describe("版10の保存(見本)を現在の版へ上げて開く", () => {
    it("写しだけを作り直して開き、未送信の変更と確定の印(3通り、利用者の無い行を含む)を、配布済みの版が読んだのと同じ列で利用者ごとに読む", async () => {
      // Given
      await seedSampleStorage();
      const storage = createRecordStorage();
      const users = [SAMPLE_USERS.A, SAMPLE_USERS.B, null];

      // When
      const read = await Promise.all(
        users.map(async (userId) =>
          [...(await storage.load(userId))].map(([roundId, group]) => ({
            roundId,
            ...group,
          })),
        ),
      );

      // Then
      expect(read).toEqual(
        users.map((userId) => SAMPLE_READ_AFTER_UPGRADE[String(userId)]),
      );
      expect(await readStoreDefinitions()).toEqual(SAMPLE_DEFINITIONS);
    });

    it("見本に足した変更は、見本に残る全ての行より後に採番され、欠番の前後の未送信の変更とともに列の順に並ぶ", async () => {
      // Given
      await seedSampleStorage();
      const storage = createRecordStorage();
      const roundId = "10000000-0000-4000-8000-000000000001";
      const added = roundUpdated({
        eventId: "e0000000-0000-4000-8000-000000000099",
        roundId,
        changes: { name: "追記" },
      });
      const sampleKeys = (await readRawStorage()).ops.map(({ key }) => key);

      // When
      await storage.append(roundId, SAMPLE_USERS.A, [added]);

      // Then
      const keys = (await readRawStorage()).ops.map(({ key }) => key);
      const addedKey = keys.find((key) => !sampleKeys.includes(key));
      // 配布済みの版が、同じ見本の後に1件追記したときに採番したseq。
      expect(addedKey).toBe(18);
      const group = (await storage.load(SAMPLE_USERS.A)).get(roundId);
      expect(
        outboxOf(recordOfStored(group ?? { base: undefined, entries: [] })).map(
          ({ eventId }) => eventId.slice(-2),
        ),
      ).toEqual(["06", "07", "10", "11", "13", "99"]);
    });

    it("新しく書いた行は、見本の行と同じ形(未送信の行は確定の印を持たず、写しの鍵は利用者とラウンド)を持つ", async () => {
      // Given
      await seedSampleStorage();
      const storage = createRecordStorage();
      const roundId = "10000000-0000-4000-8000-000000000009";
      const created = roundCreated({
        eventId: "e0000000-0000-4000-8000-000000000098",
        roundId,
      });

      // When
      await storage.append(roundId, SAMPLE_USERS.A, [created], base("new"));

      // Then
      const raw = await readRawStorage();
      const sampleOp = raw.ops.find(({ key }) => key === 4)?.value;
      const newOp = raw.ops.at(-1)?.value;
      expect(Object.keys(newOp as object).sort()).toEqual(
        Object.keys(sampleOp as object).sort(),
      );
      expect(newOp).not.toHaveProperty("confirmedFields");
      expect(
        raw.bases.find(
          ({ value }) => (value as { roundId: string }).roundId === roundId,
        ),
      ).toEqual({
        key: [SAMPLE_USERS.A, roundId],
        value: { userId: SAMPLE_USERS.A, roundId, base: base("new") },
      });
    });
  });

  describe("保存の形の版上げ", () => {
    // 変更の形が違う前の版(9)の保存。変更、写し、別の名前のstoreを持つ。
    async function seedVersion9() {
      const previous = await openDB("aims-sync", 9, {
        upgrade(database) {
          const ops = database.createObjectStore("ops", {
            keyPath: "seq",
            autoIncrement: true,
          });
          ops.createIndex("by-event-id", "eventId", { unique: true });
          ops.createIndex("by-stream", "streamId");
          database.createObjectStore("bases", {
            keyPath: ["userId", "streamId"],
          });
          database.createObjectStore("other", { keyPath: "eventId" });
        },
      });
      await previous.add("ops", {
        eventId: "e-previous",
        streamId: `round:${ROUND}`,
        userId: USER,
      });
      await previous.put("bases", {
        userId: USER,
        streamId: `round:${ROUND}`,
        base: base("v1"),
      });
      await previous.put("other", { eventId: "previous" });
      previous.close();
    }

    it("変更の形が違う版からは、移行せずに全てを作り直し、現在の版の形で保存できる", async () => {
      // Given
      await seedVersion9();

      // When
      const storage = createRecordStorage();
      await storage.append(ROUND, USER, [op("a")]);

      // Then
      expect(await groupOf(storage)).toMatchObject({
        base: undefined,
        names: ["a"],
      });
      const definitions = await readStoreDefinitions();
      expect(definitions).toEqual(SAMPLE_DEFINITIONS);
    });

    it("変更の形が同じ版から上げると、写しだけを作り直し、変更は鍵と索引と採番とともに残る", async () => {
      // Given
      await seedSampleStorage();
      const before = (await readRawStorage()).ops;

      // When
      // 次の版(12)で、写しの形だけを変えたとする。
      const next = await openDB("aims-sync", 12, {
        upgrade: (database, oldVersion) =>
          upgradeRecordDatabase(
            database as Parameters<typeof upgradeRecordDatabase>[0],
            oldVersion,
          ),
      });
      const added = await next.add("ops", {
        eventId: "e-next",
        roundId: ROUND,
        userId: USER,
        operation: op("next"),
      });
      const duplicate = await next
        .add("ops", { eventId: "e-next", roundId: ROUND, userId: USER })
        .catch((e: unknown) => e);
      const indexNames = Array.from(next.transaction("ops").store.indexNames);
      next.close();

      // Then
      const raw = await readRawStorage();
      expect(raw.bases).toEqual([]);
      expect(raw.ops.slice(0, -1)).toEqual(before);
      expect(added).toBeGreaterThan(
        Math.max(...before.map(({ key }) => key as number)),
      );
      expect((duplicate as Error).name).toBe("ConstraintError");
      expect(indexNames.sort()).toEqual(["by-event-id", "by-round"]);
    });

    it("新しい版の接続が保存の形を上げようとすると、接続を閉じて知らせ、以後の読み書きは失敗する", async () => {
      // Given
      const storage = createRecordStorage();
      const outdated = vi.fn();
      storage.onOutdated(outdated);
      await storage.append(ROUND, USER, [op("a")]);

      // When
      const next = await openDB("aims-sync", 12);
      next.close();

      // Then
      expect(outdated).toHaveBeenCalledOnce();
      await expect(storage.load(USER)).rejects.toThrow();
    });
  });
});
