import { openDB } from "idb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentVersion } from "@/storage";
import type { SyncOperation } from "../rules";
import { roundTables, roundUpdated } from "../rules/round-op-test-helpers";
import {
  createRecordStorage,
  type RecordStorage,
  upgradeRecordDatabase,
} from "./browser-record-storage";
import type { RoundBase } from "./core";
import {
  CURRENT_DEFINITIONS,
  readRawStorage,
  readStoreDefinitions,
  resetIndexedDb,
  seedVersion10,
  seedVersion11,
  seedVersion12,
  seedVersion13,
  seedVersion14,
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

// 変更のstoreの索引で引いた鍵。
async function opsKeysByIndex(index: string, query: string) {
  const database = await openDB("aims-sync");
  const keys = await database.getAllKeysFromIndex("ops", index, query);
  database.close();
  return keys;
}

// 利用者のラウンドの組。変更は名前で表す。
async function groupOf(storage: RecordStorage, roundId = ROUND, userId = USER) {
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

    it("サーバーに無い(null)写しでは、写しの行を書かない", async () => {
      // Given
      const storage = createRecordStorage();

      // When
      await storage.append(ROUND, USER, [op("a")], null);

      // Then
      expect((await groupOf(storage)).base).toBeUndefined();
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
    it("利用者の写しと変更を全てのラウンドから消し、別の利用者を残す", async () => {
      // Given
      const storage = createRecordStorage();
      await storage.commit(ROUND, USER, base("v1"), []);
      await storage.append(ROUND, USER, [op("a")]);
      await storage.append(OTHER_ROUND, USER, [op("b", OTHER_ROUND)]);
      await storage.commit(ROUND, OTHER_USER, base("v1"), []);

      // When
      await storage.erase(USER);

      // Then
      expect((await storage.load(USER)).size).toBe(0);
      expect((await groupOf(storage, ROUND, OTHER_USER)).base).toEqual(
        base("v1"),
      );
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
      expect(definitions).toEqual(CURRENT_DEFINITIONS);
    });

    // 版12までの矢の記録の操作(`seq`7)が、段13の変換を経た期待値。
    const recordedWithoutPosition = {
      key: 7,
      value: {
        seq: 7,
        eventId: "e-7",
        roundId: ROUND,
        userId: USER,
        confirmedFields: ["score", "shooter_number"],
        operation: {
          type: "shot.recorded",
          eventId: "e-7",
          distanceId: "d-1",
          endNumber: 1,
          shotNumber: 1,
          scoreStr: "10",
          scoreInt: 10,
          shooterNumber: 1,
          x: null,
          y: null,
        },
      },
    };

    // 版11までの`ops`の行(`seedVersion10`・`seedVersion11`)が、段12・13の変換を経た期待値。作成の操作にラウンドの種類`target`と距離の入力方式`shots`が、矢の記録の操作に着弾位置の無いこと(`x`・`y`のnull)が補われ、鍵、確定の印、ほかの項目と行は元のまま。
    const convertedOps = (before: { key: unknown; value: unknown }[]) => [
      {
        key: 1,
        value: {
          seq: 1,
          eventId: "e-1",
          roundId: ROUND,
          userId: USER,
          operation: {
            type: "round.created",
            eventId: "e-1",
            roundId: ROUND,
            name: "",
            roundDate: "2026-09-29",
            format: "outdoor",
            bowType: "recurve",
            creatorUserId: USER,
            mode: "target",
            distances: [
              {
                eventId: "e-created-d-1",
                id: "d-1",
                positionKey: "a",
                distance: 70,
                isMarked: true,
                totalEnds: 6,
                arrowsPerEnd: 6,
                targetFaceId: "a1000000-0000-0000-0000-000000000001",
                mode: "shots",
              },
              {
                eventId: "e-created-d-2",
                id: "d-2",
                positionKey: "b",
                distance: 50,
                isMarked: true,
                totalEnds: 6,
                arrowsPerEnd: 6,
                targetFaceId: "a1000000-0000-0000-0000-000000000001",
                mode: "shots",
              },
            ],
          },
        },
      },
      {
        key: 2,
        value: {
          seq: 2,
          eventId: "e-2",
          roundId: ROUND,
          userId: USER,
          confirmedFields: null,
          operation: {
            type: "distance.created",
            eventId: "e-2",
            id: "d-3",
            roundId: ROUND,
            positionKey: "c",
            distance: 30,
            totalEnds: 6,
            arrowsPerEnd: 6,
            targetFaceId: "a1000000-0000-0000-0000-000000000001",
            isMarked: true,
            mode: "shots",
          },
        },
      },
      before[2],
      recordedWithoutPosition,
    ];

    it("変更の形が同じ版(10)からは、写しと定義に無いstoreを消し、変更は段12・13の変換を経て鍵と索引と採番とともに残り、版は14になる", async () => {
      // Given
      await seedVersion10(USER, { otherStore: true });
      const before = (await readRawStorage()).ops;
      const storage = createRecordStorage();

      // When
      await storage.append(ROUND, USER, [op("next")]);
      // 残った変更と同じイベントIDの変更は、一意の索引で保存できない。
      const duplicate = await storage
        .append(ROUND, USER, [op("1")])
        .catch((e: unknown) => e);

      // Then
      const raw = await readRawStorage();
      expect(raw.bases).toEqual([]);
      expect(raw.ops.slice(0, -1)).toEqual(convertedOps(before));
      expect(raw.ops.at(-1)?.key).toBeGreaterThan(
        Math.max(...before.map(({ key }) => key as number)),
      );
      expect((duplicate as DOMException).name).toBe("ConstraintError");
      expect(await opsKeysByIndex("by-round", ROUND)).toEqual(
        raw.ops.map(({ key }) => key),
      );
      expect(await readStoreDefinitions()).toEqual(CURRENT_DEFINITIONS);
    });

    it("版11の保存を開くと、作成の操作に種類と入力方式を、矢の記録の操作に着弾位置の無いことを補い、ほかの行は変えず、写しを消して版14にする", async () => {
      // Given
      await seedVersion11(USER);
      const before = await readRawStorage();
      expect(before.bases).toHaveLength(1);

      // When
      const storage = createRecordStorage();
      await storage.append(ROUND, USER, [op("next")]);

      // Then
      const raw = await readRawStorage();
      expect(raw.bases).toEqual([]);
      expect(raw.ops.slice(0, -1)).toEqual(convertedOps(before.ops));
      expect(await opsKeysByIndex("by-event-id", "e-2")).toEqual([2]);
      expect(await opsKeysByIndex("by-round", ROUND)).toEqual(
        raw.ops.map(({ key }) => key),
      );
      expect(raw.ops.at(-1)?.key).toBeGreaterThan(7);
      expect(await readStoreDefinitions()).toEqual(CURRENT_DEFINITIONS);
    });

    it("版12の保存を開くと、矢の記録の操作に着弾位置の無いことを補い、ほかの行は変えず、写しを消して版14にする", async () => {
      // Given
      await seedVersion12(USER);
      const before = await readRawStorage();
      expect(before.bases).toHaveLength(1);

      // When
      await createRecordStorage().load(OTHER_USER);

      // Then
      const raw = await readRawStorage();
      expect(raw.bases).toEqual([]);
      expect(raw.ops).toEqual([
        before.ops[0],
        before.ops[1],
        before.ops[2],
        recordedWithoutPosition,
      ]);
      expect(await readStoreDefinitions()).toEqual(CURRENT_DEFINITIONS);
    });

    it("版13の保存を開くと、変更の行は鍵・索引・採番とともに変えず、写しを消して版14にする", async () => {
      // Given
      await seedVersion13(USER);
      const before = await readRawStorage();
      expect(before.bases).toHaveLength(1);
      expect(before.ops).toHaveLength(4);

      // When
      await createRecordStorage().load(OTHER_USER);

      // Then
      const raw = await readRawStorage();
      expect(raw.bases).toEqual([]);
      expect(raw.ops).toEqual(before.ops);
      expect(await readStoreDefinitions()).toEqual(CURRENT_DEFINITIONS);
    });

    it("現在の版(14)の保存は、変更も写しも変えない", async () => {
      // Given
      await seedVersion14(USER);
      const before = await readRawStorage();

      // When
      await createRecordStorage().load(OTHER_USER);

      // Then
      expect(await readRawStorage()).toEqual(before);
      expect((await readStoreDefinitions()).version).toBe(14);
    });

    it("新しい版の接続が保存の形を上げようとすると、接続を閉じて知らせ、以後の読み書きは失敗する", async () => {
      // Given
      const storage = createRecordStorage();
      const outdated = vi.fn();
      storage.onOutdated(outdated);
      await storage.append(ROUND, USER, [op("a")]);

      // When
      const next = await openDB("aims-sync", 15);
      next.close();

      // Then
      expect(outdated).toHaveBeenCalledOnce();
      await expect(storage.load(USER)).rejects.toThrow();
    });

    describe("規則の表に従った版上げ(合成した表)", () => {
      type RecordHistory = NonNullable<
        Parameters<typeof upgradeRecordDatabase>[3]
      >;
      type RecordStep = RecordHistory["steps"][number];
      type Row = { key: unknown; value: unknown };
      type OpsRow = { eventId: string; converted?: number[] };

      // 床(版10)のstoreの形。実際の床と同じ鍵と索引。
      const FloorStores = {
        ops: {
          keyPath: "seq",
          autoIncrement: true,
          indexes: {
            "by-event-id": { keyPath: "eventId", unique: true },
            "by-round": { keyPath: "roundId", unique: false },
          },
        },
        bases: {
          keyPath: ["userId", "roundId"],
          autoIncrement: false,
          indexes: {},
        },
      };

      const historyOf = (...steps: RecordStep[]): RecordHistory => ({
        floor: 10,
        stores: FloorStores,
        steps,
      });

      const eraseBases = (version: number): RecordStep => ({
        version,
        rules: { bases: { kind: "erase" } },
      });

      // 変更の行に、適用した段の版を順に残す変換。`failOn`のイベントIDの行では投げる。
      const convertOps = (version: number, failOn?: string): RecordStep => ({
        version,
        rules: {
          ops: {
            kind: "convert",
            convert: (row: OpsRow) => {
              if (row.eventId === failOn) throw new Error("変換できない");
              return { ...row, converted: [...(row.converted ?? []), version] };
            },
          },
        },
      });

      const converted = (rows: Row[], version: number): Row[] =>
        rows.map(({ key, value }) => ({
          key,
          value: { ...(value as object), converted: [version] },
        }));

      // 表の現在の版で、表に従って保存を開く。
      async function openWith(history: RecordHistory) {
        const database = await openDB("aims-sync", currentVersion(history), {
          upgrade: (opened, oldVersion, _newVersion, transaction) =>
            upgradeRecordDatabase(
              opened as Parameters<typeof upgradeRecordDatabase>[0],
              transaction as unknown as Parameters<
                typeof upgradeRecordDatabase
              >[1],
              oldVersion,
              history,
            ),
        });
        database.close();
      }

      // 空の端末に版10の保存を作り、表を順に開いた後の、行と定義。
      async function upgradeVersion10(...histories: RecordHistory[]) {
        resetIndexedDb();
        await seedVersion10(USER);
        for (const history of histories) await openWith(history);
        return {
          raw: await readRawStorage(),
          definitions: await readStoreDefinitions(),
        };
      }

      it("版10から13へ一度に上げた結果は、11・12・13と1版ずつ上げた結果と同じで、段を順に適用した結果である", async () => {
        // Given
        const history = historyOf(
          eraseBases(11),
          convertOps(12),
          eraseBases(13),
        );
        const cut = (k: number) => ({
          ...history,
          steps: history.steps.slice(0, k),
        });
        await seedVersion10(USER);
        const before = await readRawStorage();

        // When
        const atOnce = await upgradeVersion10(history);
        const oneByOne = await upgradeVersion10(cut(1), cut(2), cut(3));

        // Then
        expect(oneByOne).toEqual(atOnce);
        expect(atOnce.raw).toEqual({
          ops: converted(before.ops, 12),
          bases: [],
        });
        expect(atOnce.definitions.version).toBe(13);
      });

      it("段に書いていないstoreの行は、その段を経ても変わらない", async () => {
        // Given
        await seedVersion11(USER);
        const before = await readRawStorage();

        // When
        await openWith(historyOf(eraseBases(11), convertOps(12)));

        // Then
        const raw = await readRawStorage();
        expect(raw.bases).toEqual(before.bases);
        expect(raw.ops).toEqual(converted(before.ops, 12));
      });

      describe("鍵・索引を定義し直す段", () => {
        // 変更のstoreの索引`by-round`を外し、`by-user`を足す。
        const redefine: RecordStep = {
          version: 11,
          rules: { ops: { kind: "keep" } },
          stores: {
            ops: {
              keyPath: "seq",
              autoIncrement: true,
              indexes: {
                "by-event-id": { keyPath: "eventId", unique: true },
                "by-user": { keyPath: "userId", unique: false },
              },
            },
          },
        };

        it("版10から上げると、行を全て保ち、新しい索引で引け、定義が段の形になる", async () => {
          // Given
          await seedVersion10(USER);
          const before = await readRawStorage();

          // When
          await openWith(historyOf(redefine));

          // Then
          const raw = await readRawStorage();
          expect(raw.ops).toEqual(before.ops);
          expect(await opsKeysByIndex("by-user", USER)).toEqual(
            before.ops.map(({ key }) => key),
          );
          const { stores } = await readStoreDefinitions();
          expect(stores.find(({ name }) => name === "ops")).toEqual({
            name: "ops",
            keyPath: "seq",
            autoIncrement: true,
            indexes: [
              {
                name: "by-event-id",
                keyPath: "eventId",
                unique: true,
                multiEntry: false,
              },
              {
                name: "by-user",
                keyPath: "userId",
                unique: false,
                multiEntry: false,
              },
            ],
          });
        });

        it("新規の端末の定義は、版10から上げた端末の定義と同じである", async () => {
          // Given
          const history = historyOf(redefine);
          const upgraded = (await upgradeVersion10(history)).definitions;
          resetIndexedDb();

          // When
          await openWith(history);

          // Then
          expect(await readStoreDefinitions()).toEqual(upgraded);
        });
      });

      it("変換が投げる行だけを消し、ほかの行は変換し、段に書いていないstoreは変えない", async () => {
        // Given
        await seedVersion10(USER);
        const before = await readRawStorage();

        // When
        await openWith(historyOf(convertOps(11, "e-2")));

        // Then
        const raw = await readRawStorage();
        expect(raw.ops).toEqual(
          converted(
            before.ops.filter(({ key }) => key !== 2),
            11,
          ),
        );
        expect(raw.bases).toEqual(before.bases);
      });
    });
  });
});
