import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createContentFetcher,
  FETCH_TIMEOUT_MS,
  type SessionReading,
} from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import type { DatabaseGateway, DbResponse, DbSchemaOf } from "@/server";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createStorage } from "@/storage";
import type { PresetRecord, Presets, TargetFaceOption } from "../rules";
import {
  seedTargetFace,
  seedTargetFaces,
  withReversedArrays,
} from "../rules/target-face-test-helpers";
import { createReference, type PresetToSave } from "./reference";
import { ROUND_PRESET_SELECT, TARGET_FACE_SELECT } from "./reference-columns";
import { storeTargetFaceCopy } from "./reference-test-helpers";

type RoundsDatabase = DatabaseGateway<DbSchemaOf<"rounds">>;

const A1 = "a1000000-0000-0000-0000-000000000001";
const A2 = "a1000000-0000-0000-0000-000000000002";
const A3 = "a1000000-0000-0000-0000-000000000003";

const ok = (data: unknown): DbResponse => ({ data, error: null, status: 200 });
const commFailed: DbResponse = {
  data: null,
  error: { message: "fetch failed" },
  status: 0,
};
const rejected: DbResponse = {
  data: null,
  error: { code: "42501", message: "権限がありません。" },
  status: 403,
};

function presetRecord(
  id: string,
  ownerId: string | null,
  overrides: Partial<PresetRecord> = {},
): PresetRecord {
  return {
    id,
    name: id,
    format: "outdoor",
    bow_type: "recurve",
    owner_id: ownerId,
    created_at: "2026-09-01T00:00:00Z",
    preset_distances: [
      {
        id: `${id}-distance`,
        position_key: "a",
        distance: 70,
        is_marked: true,
        total_ends: 6,
        arrows_per_end: 6,
        target_face_id: A1,
        target_faces: { size: 122, target_face_spots: [] },
      },
    ],
    ...overrides,
  };
}

const presetToSave: PresetToSave = {
  name: "練習用",
  format: "outdoor",
  bowType: "recurve",
  distances: [
    {
      position_key: "a",
      distance: 70,
      total_ends: 6,
      arrows_per_end: 6,
      target_face_id: "face-1",
      is_marked: true,
    },
    {
      position_key: "b",
      distance: null,
      total_ends: 6,
      arrows_per_end: 3,
      target_face_id: "face-2",
      is_marked: false,
    },
  ],
};

type Responder = () => Promise<DbResponse>;

// データベースの境界を、表ごと・操作ごとに応答を差し込める偽の接続で模す。既定は空の一覧と成功。
function fakeDatabase(
  responders: {
    targetFaces?: Responder;
    presets?: Responder;
    rpc?: Responder;
    delete?: Responder;
  } = {},
) {
  const select = vi.fn(async (query: { table: string }) => {
    if (query.table === "target_faces") {
      return (responders.targetFaces ?? (async () => ok([])))();
    }
    if (query.table === "preset_rounds") {
      return (responders.presets ?? (async () => ok([])))();
    }
    throw new Error(`参照は${query.table}を読まない`);
  });
  const rpc = vi.fn(responders.rpc ?? (async () => ok("new-preset-id")));
  const deleteCommand = vi.fn(
    responders.delete ?? (async () => ok(null) as DbResponse),
  );
  const database = {
    select,
    selectRpc: async () => {
      throw new Error("参照は関数の問い合わせを使わない");
    },
    update: async () => {
      throw new Error("参照は更新を使わない");
    },
    delete: deleteCommand,
    rpc,
  } as unknown as RoundsDatabase;
  return { database, select, rpc, deleteCommand };
}

// 実物の端末の保存(テスト環境のlocalStorage)と実物の取得の手続きに、偽の接続・セッション・通信の状態・時計・端末の識別を渡して組む。
function setup(
  options: {
    database?: ReturnType<typeof fakeDatabase>;
    offline?: boolean;
    readings?: SessionReading[];
    identity?: string | null;
  } = {},
) {
  const clock = createManualClock(1000);
  const connectivity = createFakeConnectivity(options.offline);
  const { sessionReader, readSession } = createFakeSignedInReader(
    options.readings,
  );
  const identity = {
    userId: options.identity === undefined ? "user-1" : options.identity,
  };
  const db = options.database ?? fakeDatabase();
  const reference = createReference({
    storage: createStorage(),
    identity: { read: () => identity.userId },
    content: createContentFetcher({ sessionReader, connectivity, clock }),
    database: db.database,
    connectivity,
  });
  return { reference, clock, identity, readSession, ...db };
}

// 端末の識別によらず、利用者の写しを、保存の名前と値の形のまま読む。
function storedOf(kind: "target-faces" | "presets", userId: string) {
  const raw = localStorage.getItem(`aims:reference:${kind}:${userId}`);
  return raw === null ? null : (JSON.parse(raw) as unknown);
}

function seedFaceSnapshot(userId: string) {
  storeTargetFaceCopy(userId, [seedTargetFace("A1")]);
}

const idsOf = (faces: readonly { id: string }[]) => faces.map((f) => f.id);
const presetIds = (presets: Presets) =>
  [...presets.personal, ...presets.global].map((p) => p.id);
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  localStorage.clear();
});

describe("的の写し(targetFaces)", () => {
  it("取得した的を並べ、問い合わせに使った利用者の写しへ、配布済みの端末と同じ名前と形({shape, data})で残し、並べた一覧を返す", async () => {
    // Given
    const { reference } = setup({
      database: fakeDatabase({
        targetFaces: async () =>
          ok([seedTargetFace("A3"), seedTargetFace("A2")]),
      }),
    });

    // When
    const result = await reference.targetFaces.fetch();

    // Then
    expect(result.status === "ok" && idsOf(result.data)).toEqual([A2, A3]);
    expect(storedOf("target-faces", "user-1")).toEqual({
      shape: TARGET_FACE_SELECT,
      data: [seedTargetFace("A2"), seedTargetFace("A3")],
    });
    expect(reference.targetFaces.saved()).toEqual([
      seedTargetFace("A2"),
      seedTargetFace("A3"),
    ]);
  });

  it("的は、表target_facesを取得の列で、絞らずに1回だけ問い合わせ、ほかの表を読まない(要求のパスは/rest/v1/target_faces?になる)", async () => {
    // Given
    const { reference, select } = setup();

    // When
    await reference.targetFaces.fetch();

    // Then
    expect(select).toHaveBeenCalledExactlyOnceWith({
      table: "target_faces",
      columns: TARGET_FACE_SELECT,
    });
  });

  it("的が0件でも、空の一覧を写しに残す", async () => {
    // Given
    const { reference } = setup();

    // When
    const result = await reference.targetFaces.fetch();

    // Then
    expect(result).toEqual({ status: "ok", data: [] });
    expect(reference.targetFaces.saved()).toEqual([]);
  });

  it.each([
    ["オフライン", { offline: true }, commFailed, { status: "offline" }],
    ["通信失敗", { offline: false }, commFailed, { status: "error" }],
    ["サーバーの拒否", { offline: false }, rejected, { status: "error" }],
  ] as const)(
    "%sのときは、結果をそのまま返し、前の写しを書き換えない",
    async (_label, conditions, response, expected) => {
      // Given
      seedFaceSnapshot("user-1");
      const { reference } = setup({
        ...conditions,
        database: fakeDatabase({ targetFaces: async () => response }),
      });

      // When
      const result = await reference.targetFaces.fetch();

      // Then
      expect(result).toEqual(expected);
      expect(idsOf(reference.targetFaces.saved() ?? [])).toEqual([A1]);
    },
  );

  it("上限(FETCH_TIMEOUT_MS)を超えた後に届いた結果は、写しに残さない", async () => {
    // Given
    const late = Promise.withResolvers<DbResponse>();
    const { reference, clock } = setup({
      database: fakeDatabase({ targetFaces: () => late.promise }),
    });
    const outcomes: unknown[] = [];
    void reference.targetFaces.fetch().then((r) => outcomes.push(r));
    await clock.advanceAsync(FETCH_TIMEOUT_MS);

    // When
    late.resolve(ok([seedTargetFace("A1")]));
    await clock.advanceAsync(5_000);

    // Then
    expect(outcomes).toEqual([{ status: "error" }]);
    expect(storedOf("target-faces", "user-1")).toBeNull();
  });
});

describe("プリセットの写し(presets)", () => {
  it("取得したプリセットを個人と公式に振り分けて構成の順に並べ、問い合わせに使った利用者の写しへ、配布済みの端末と同じ名前と形で残す", async () => {
    // Given
    const rows = [
      presetRecord("global-field", null, { format: "field" }),
      presetRecord("personal-indoor", "user-1", { format: "indoor" }),
      presetRecord("global-outdoor", null),
      presetRecord("personal-outdoor", "user-1"),
    ];
    const { reference } = setup({
      database: fakeDatabase({ presets: async () => ok(rows) }),
    });

    // When
    const result = await reference.presets.fetch();

    // Then
    const expected = {
      personal: [rows[3], rows[1]],
      global: [rows[2], rows[0]],
    };
    expect(result).toEqual({ status: "ok", data: expected });
    expect(storedOf("presets", "user-1")).toEqual({
      shape: ROUND_PRESET_SELECT,
      data: expected,
    });
    expect(reference.presets.saved()).toEqual(expected);
  });

  it("確かめたセッションの利用者で、自分の個人プリセットと公式プリセットだけを要求する1回の問い合わせを発行し、問い合わせの前に認証を読み直さない", async () => {
    // Given
    const { reference, select, readSession } = setup();

    // When
    await reference.presets.fetch();

    // Then
    expect(select).toHaveBeenCalledExactlyOnceWith({
      table: "preset_rounds",
      columns: ROUND_PRESET_SELECT,
      filters: [
        { op: "or", expression: "owner_id.is.null,owner_id.eq.user-1" },
      ],
    });
    expect(readSession).toHaveBeenCalledTimes(1);
  });

  it("0件でも、個人・公式ともに空の一覧を返して写しに残す", async () => {
    // Given
    const { reference } = setup();

    // When
    const result = await reference.presets.fetch();

    // Then
    expect(result).toEqual({
      status: "ok",
      data: { personal: [], global: [] },
    });
    expect(reference.presets.saved()).toEqual({ personal: [], global: [] });
  });

  it.each([
    ["オフライン", { offline: true }, commFailed, { status: "offline" }],
    ["通信失敗", { offline: false }, commFailed, { status: "error" }],
    ["サーバーの拒否", { offline: false }, rejected, { status: "error" }],
  ] as const)(
    "%sのときは、写しがあっても代わりにせず結果をそのまま返し、写しを書き換えない",
    async (_label, conditions, response, expected) => {
      // Given
      const kept = setup({
        database: fakeDatabase({
          presets: async () => ok([presetRecord("saved", null)]),
        }),
      });
      await kept.reference.presets.fetch();
      const { reference } = setup({
        ...conditions,
        database: fakeDatabase({ presets: async () => response }),
      });

      // When
      const result = await reference.presets.fetch();

      // Then
      expect(result).toEqual(expected);
      expect(presetIds(reference.presets.saved() as Presets)).toEqual([
        "saved",
      ]);
    },
  );

  it("取得できたときは、写しがあっても最新で上書きする", async () => {
    // Given
    const responses = [
      ok([presetRecord("first", null)]),
      ok([presetRecord("second", null)]),
    ];
    const { reference } = setup({
      database: fakeDatabase({
        presets: async () => responses.shift() as DbResponse,
      }),
    });
    await reference.presets.fetch();

    // When
    await reference.presets.fetch();

    // Then
    expect(presetIds(reference.presets.saved() as Presets)).toEqual(["second"]);
  });
});

describe("写しの読取り(saved)", () => {
  it("端末の識別の利用者の写しだけを読み、別の利用者の写しと、ほかの種類の写しは読まない", async () => {
    // Given
    const { reference, identity } = setup();
    seedFaceSnapshot("user-1");

    // When
    const own = reference.targetFaces.saved();
    const otherKind = reference.presets.saved();
    identity.userId = "user-2";
    const otherUser = reference.targetFaces.saved();

    // Then
    expect(idsOf(own ?? [])).toEqual([A1]);
    expect(otherKind).toBeNull();
    expect(otherUser).toBeNull();
  });

  it("端末の識別が無いときは、写しを読まない", () => {
    // Given
    const { reference } = setup({ identity: null });
    seedFaceSnapshot("user-1");

    // When
    const saved = reference.targetFaces.saved();

    // Then
    expect(saved).toBeNull();
  });

  it.each([
    ["target-faces", "的"],
    ["presets", "プリセット"],
  ] as const)(
    "%s(%s)の写しのshapeが今の取得の列と違えば(取得する列を変えた前のビルドの写し)、無いものとして扱う",
    (kind, _label) => {
      // Given
      const { reference } = setup();
      localStorage.setItem(
        `aims:reference:${kind}:user-1`,
        JSON.stringify({ shape: "id, old", data: [] }),
      );

      // When
      const saved =
        kind === "presets"
          ? reference.presets.saved()
          : reference.targetFaces.saved();

      // Then
      expect(saved).toBeNull();
    },
  );

  it("この実装以外が書いた壊れた値は想定外として投げる", () => {
    // Given
    const { reference } = setup();
    localStorage.setItem("aims:reference:target-faces:user-1", "{broken");

    // When
    const read = () => reference.targetFaces.saved();

    // Then
    expect(read).toThrow();
  });
});

describe("取得を始めた利用者への帰属", () => {
  it("取得の間に端末の識別が別の利用者に替わっても、結果は問い合わせに使ったセッションの利用者の写しへ書き、今の利用者の写しにはしない", async () => {
    // Given
    const pending = Promise.withResolvers<DbResponse>();
    const { reference, identity } = setup({
      readings: [{ status: "authenticated", userId: "user-1" }],
      database: fakeDatabase({ targetFaces: () => pending.promise }),
    });
    const fetching = reference.targetFaces.fetch();
    await flush();
    identity.userId = "user-2";

    // When
    pending.resolve(ok([seedTargetFace("A1")]));
    await fetching;

    // Then
    expect(reference.targetFaces.saved()).toBeNull();
    expect(storedOf("target-faces", "user-2")).toBeNull();
    expect(storedOf("target-faces", "user-1")).toMatchObject({
      data: [{ id: A1 }],
    });
  });

  it("プリセットも、問い合わせに使ったセッションの利用者で絞り、その利用者の写しへ書く", async () => {
    // Given
    const { reference, select } = setup({
      readings: [{ status: "authenticated", userId: "user-session" }],
      identity: "user-device",
    });

    // When
    await reference.presets.fetch();

    // Then
    expect(select).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: [
          {
            op: "or",
            expression: "owner_id.is.null,owner_id.eq.user-session",
          },
        ],
      }),
    );
    expect(storedOf("presets", "user-session")).not.toBeNull();
    expect(storedOf("presets", "user-device")).toBeNull();
  });
});

describe("的の写しの通知(watch)", () => {
  it("的の写しを書くと知らせ、解除した後とプリセットの写しを書いたときは知らせない", async () => {
    // Given
    const { reference } = setup();
    const faces = vi.fn();
    const stopFaces = reference.targetFaces.watch(faces);

    // When
    await reference.targetFaces.fetch();
    await reference.presets.fetch();
    stopFaces();
    await reference.targetFaces.fetch();

    // Then
    expect(faces).toHaveBeenCalledTimes(1);
  });

  it("取得に失敗したときは知らせない", async () => {
    // Given
    const { reference } = setup({
      database: fakeDatabase({ targetFaces: async () => commFailed }),
    });
    const listener = vi.fn();
    reference.targetFaces.watch(listener);

    // When
    await reference.targetFaces.fetch();

    // Then
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("プリセットの書き込み", () => {
  it("保存は、関数save_round_as_presetを、最上位だけを外部の引数名に写して1回呼ぶ。距離は行の名前のまま、未設定の要素もnullのまま渡す", async () => {
    // Given
    const { reference, rpc } = setup();

    // When
    const result = await reference.savePreset(presetToSave);

    // Then
    expect(result).toEqual({ status: "ok", data: null });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("save_round_as_preset", {
      p_name: "練習用",
      p_format: "outdoor",
      p_bow_type: "recurve",
      p_distances: presetToSave.distances,
    });
  });

  it("削除は、表preset_roundsをidのeq1つで絞って1回削除する。対象の行が無い(行の判定で消せない場合を含む)応答でも、エラー無しなら成功を返す", async () => {
    // Given
    const { reference, deleteCommand } = setup({
      database: fakeDatabase({ delete: async () => ok([]) }),
    });

    // When
    const result = await reference.deletePreset("preset-1");

    // Then
    expect(result).toEqual({ status: "ok", data: null });
    expect(deleteCommand).toHaveBeenCalledExactlyOnceWith({
      table: "preset_rounds",
      filters: [{ op: "eq", column: "id", value: "preset-1" }],
    });
  });

  const Writes = [
    [
      "保存",
      "rpc",
      (r: ReturnType<typeof createReference>) => r.savePreset(presetToSave),
    ],
    [
      "削除",
      "delete",
      (r: ReturnType<typeof createReference>) => r.deletePreset("preset-1"),
    ],
  ] as const;

  it.each(Writes)(
    "%sの書き込みが成功すると、書き込みの後にプリセットの取り直しを始め、その完了を待たずに成功を返す",
    async (_label, operation, run) => {
      // Given
      const calls: string[] = [];
      const { reference } = setup({
        database: fakeDatabase({
          [operation]: async () => {
            calls.push("write");
            return ok(null);
          },
          presets: () => {
            calls.push("fetch");
            return new Promise<never>(() => {});
          },
        }),
      });

      // When
      const result = await run(reference);
      await flush();

      // Then
      expect(result).toEqual({ status: "ok", data: null });
      expect(calls).toEqual(["write", "fetch"]);
    },
  );

  it.each(Writes)(
    "%sの書き込みに応答のエラーがあれば、errorを返し、取り直さない",
    async (_label, operation, run) => {
      // Given
      const { reference, select } = setup({
        database: fakeDatabase({ [operation]: async () => rejected }),
      });

      // When
      const result = await run(reference);
      await flush();

      // Then
      expect(result).toEqual({ status: "error" });
      expect(select).not.toHaveBeenCalled();
    },
  );

  it.each(Writes)(
    "%sの書き込みが上限(FETCH_TIMEOUT_MS)までに終わらなければerrorを返し、その後に成功すると取り直しを始める",
    async (_label, operation, run) => {
      // Given
      const pending = Promise.withResolvers<DbResponse>();
      const { reference, clock, select } = setup({
        database: fakeDatabase({ [operation]: () => pending.promise }),
      });
      const result = run(reference);
      await clock.advanceAsync(FETCH_TIMEOUT_MS);

      // When
      pending.resolve(ok(null));
      await flush();

      // Then
      expect(await result).toEqual({ status: "error" });
      expect(select).toHaveBeenCalledTimes(1);
    },
  );

  it("取り直しの結果は、プリセットの写しを最新にする", async () => {
    // Given
    const { reference } = setup({
      database: fakeDatabase({
        presets: async () => ok([presetRecord("saved-now", "user-1")]),
      }),
    });

    // When
    await reference.savePreset(presetToSave);
    await flush();

    // Then
    expect(presetIds(reference.presets.saved() as Presets)).toEqual([
      "saved-now",
    ]);
  });
});

// 的の並びは、取得の結果の一覧で確かめる。
async function orderedFaces(records: TargetFaceOption[]) {
  const { reference } = setup({
    database: fakeDatabase({ targetFaces: async () => ok(records) }),
  });
  const result = await reference.targetFaces.fetch();
  if (result.status !== "ok") throw new Error("的を取得できません。");
  return result.data;
}

// プリセットの並びと振り分けは、取得の結果で確かめる。
async function orderedPresets(records: PresetRecord[]) {
  const { reference } = setup({
    database: fakeDatabase({ presets: async () => ok(records) }),
  });
  const result = await reference.presets.fetch();
  if (result.status !== "ok") throw new Error("プリセットを取得できません。");
  return result.data;
}

// 公式の的19件の表示順。
const SEED_ORDER = [
  "a1000000-0000-0000-0000-000000000001",
  "a1000000-0000-0000-0000-000000000002",
  "a1000000-0000-0000-0000-000000000003",
  "a1000000-0000-0000-0000-000000000004",
  "a1000000-0000-0000-0000-000000000005",
  "a1000000-0000-0000-0000-000000000006",
  "b1000000-0000-0000-0000-000000000001",
  "b1000000-0000-0000-0000-000000000003",
  "b1000000-0000-0000-0000-000000000004",
  "a1000000-0000-0000-0000-000000000007",
  "a1000000-0000-0000-0000-000000000008",
  "a1000000-0000-0000-0000-000000000009",
  "b1000000-0000-0000-0000-000000000002",
  "b1000000-0000-0000-0000-000000000005",
  "b1000000-0000-0000-0000-000000000006",
  "a1000000-0000-0000-0000-000000000010",
  "a1000000-0000-0000-0000-000000000011",
  "a1000000-0000-0000-0000-000000000012",
  "a1000000-0000-0000-0000-000000000013",
];

// 並びの規則を段ごとに確かめる合成の的。比較が読む属性と、点数帯の下限を決める1つのリングだけを持つ。
type Ranked = {
  id: string;
  format: string;
  size: number;
  bow_type: string[];
  placement: string;
  minScore: number;
};

function ranked({ minScore, ...attributes }: Ranked): TargetFaceOption {
  return {
    ...attributes,
    target_face_spots: [
      {
        center_x: 0,
        center_y: 0,
        target_face_rings: [
          {
            radius: 1,
            color: "#FFE552",
            line_color: null,
            z_index: 1,
            score_str: String(minScore),
            score_int: minScore,
          },
        ],
      },
    ],
  };
}

// 比較する段より下の条件で、先に並ぶ側の値と後に並ぶ側の値。
const FAVORED: Ranked = {
  id: "a",
  format: "indoor",
  size: 122,
  bow_type: ["recurve"],
  placement: "single",
  minScore: 1,
};
const DISFAVORED: Ranked = {
  id: "z",
  format: "indoor",
  size: 40,
  bow_type: ["compound"],
  placement: "vertical",
  minScore: 6,
};

describe("的の並び(targetFaces.fetch)", () => {
  it("公式の的19件を逆順で渡すと、表示順に並べる", async () => {
    // Given

    // When
    const byId = new Map(seedTargetFaces().map((face) => [face.id, face]));
    const reversed = [...SEED_ORDER]
      .reverse()
      .map((id) => byId.get(id) as TargetFaceOption);
    const ordered = await orderedFaces(reversed);

    // Then
    expect(idsOf(ordered)).toEqual(SEED_ORDER);
  });

  it("元の配列を並べ替えない", async () => {
    // Given
    const records = [seedTargetFace("A10"), seedTargetFace("A1")];

    // When
    await orderedFaces(records);

    // Then
    expect(idsOf(records)).toEqual([
      "a1000000-0000-0000-0000-000000000010",
      "a1000000-0000-0000-0000-000000000001",
    ]);
  });

  // 下の条件が逆の順を示す組合せは公式の的に無いものを含むが、段の優先の判定そのものが検証の対象である。
  it.each<[string, Ranked, Ranked]>([
    [
      "種別はoutdoorがindoorより先",
      { ...DISFAVORED, format: "outdoor" },
      { ...FAVORED, format: "indoor" },
    ],
    [
      "種別はindoorがfieldより先",
      { ...DISFAVORED, format: "indoor" },
      { ...FAVORED, format: "field" },
    ],
    [
      "サイズは大きい方が先",
      { ...DISFAVORED, size: 80 },
      { ...FAVORED, size: 60 },
    ],
    [
      "弓種はリカーブを含む的がコンパウンドだけの的より先",
      { ...DISFAVORED, size: 60, bow_type: ["recurve", "compound"] },
      { ...FAVORED, size: 60, bow_type: ["compound"] },
    ],
    [
      "配置は単一が三角三つ目より先",
      { ...DISFAVORED, size: 60, bow_type: ["recurve"], placement: "single" },
      { ...FAVORED, size: 60, placement: "triangle" },
    ],
    [
      "配置は三角三つ目が縦三つ目より先",
      {
        ...DISFAVORED,
        size: 60,
        bow_type: ["recurve"],
        placement: "triangle",
      },
      { ...FAVORED, size: 60, placement: "vertical" },
    ],
    [
      "点数帯は下限の低い方が先",
      {
        ...DISFAVORED,
        size: 60,
        bow_type: ["recurve"],
        placement: "single",
        minScore: 1,
      },
      { ...FAVORED, size: 60, minScore: 5 },
    ],
  ])(
    "%s(下の条件が逆の順を示しても変わらない)",
    async (_rule, first, second) => {
      // Given

      // When
      const ordered = await orderedFaces([ranked(second), ranked(first)]);

      // Then
      expect(idsOf(ordered)).toEqual([first.id, second.id]);
    },
  );

  it("点数帯は、全てのリングのうち最も低い点数で比べる", async () => {
    // Given
    const withExtraRing = (face: TargetFaceOption, score: number) => ({
      ...face,
      target_face_spots: face.target_face_spots.map((spot) => ({
        ...spot,
        target_face_rings: [
          ...spot.target_face_rings,
          { ...spot.target_face_rings[0], score_int: score, z_index: 9 },
        ],
      })),
    });
    const lowerBound = withExtraRing(
      ranked({ ...FAVORED, id: "z", minScore: 1 }),
      10,
    );
    const higherBound = withExtraRing(
      ranked({ ...FAVORED, id: "a", minScore: 5 }),
      6,
    );

    // When
    const ordered = await orderedFaces([higherBound, lowerBound]);

    // Then
    expect(idsOf(ordered)).toEqual(["z", "a"]);
  });

  // 公式の的にベアボウだけの的は無いが、弓種の群の判定が検証の対象である。
  it("ベアボウだけの的は、コンパウンドだけの的より先に並べる", async () => {
    // Given

    // When
    const compoundOnly = ranked({ ...FAVORED, bow_type: ["compound"] });
    const barebowOnly = ranked({
      ...DISFAVORED,
      size: 122,
      bow_type: ["barebow"],
    });
    const ordered = await orderedFaces([compoundOnly, barebowOnly]);

    // Then
    expect(idsOf(ordered)).toEqual(["z", "a"]);
  });

  // 公式の的に属性が全て同じ2件は無いが、同順位の並びの再現が検証の対象である。
  it("他の属性が同じならIDの昇順に並べ、渡す順によらない", async () => {
    // Given

    // When
    const first = ranked({ ...FAVORED, id: "a" });
    const second = ranked({ ...FAVORED, id: "b" });
    const fromReversed = await orderedFaces([second, first]);
    const fromOrdered = await orderedFaces([first, second]);

    // Then
    expect(idsOf(fromReversed)).toEqual(["a", "b"]);
    expect(idsOf(fromOrdered)).toEqual(["a", "b"]);
  });

  it("弓種、スポット、リングの配列の順が逆でも、同じ順に並べる", async () => {
    // Given

    // When
    const ordered = await orderedFaces(
      seedTargetFaces().map(withReversedArrays),
    );

    // Then
    expect(idsOf(ordered)).toEqual(SEED_ORDER);
  });
});

type PresetOverrides = {
  id: string;
  format?: string;
  bow_type?: string;
  created_at?: string;
  owner_id?: string | null;
  distances?: { position_key: string; distance: number | null }[];
};

function orderPreset({
  id,
  format = "outdoor",
  bow_type = "recurve",
  created_at = "2026-09-01T00:00:00Z",
  owner_id = null,
  distances = [{ position_key: "a", distance: 70 }],
}: PresetOverrides): PresetRecord {
  return {
    id,
    name: id,
    format,
    bow_type,
    owner_id,
    created_at,
    preset_distances: distances.map((d, index) => ({
      id: `${id}-distance-${index}`,
      position_key: d.position_key,
      distance: d.distance,
      is_marked: true,
      total_ends: 6,
      arrows_per_end: 6,
      target_face_id: "face-1",
      target_faces: { size: 122, target_face_spots: [] },
    })),
  };
}

async function sortedIds(presets: PresetRecord[]) {
  // owner_idが全て同じ(公式)なので、並びは公式の側に出る。
  return (await orderedPresets(presets)).global.map((p) => p.id);
}

describe("プリセットの並び(presets.fetch)", () => {
  it("種別をアウトドア・インドア・フィールドの順に並べる", async () => {
    // Given

    // When
    const ids = await sortedIds([
      orderPreset({ id: "field", format: "field" }),
      orderPreset({ id: "outdoor", format: "outdoor" }),
      orderPreset({ id: "indoor", format: "indoor" }),
    ]);

    // Then
    expect(ids).toEqual(["outdoor", "indoor", "field"]);
  });

  it("同じ種別の中では、弓種をリカーブ・コンパウンド・ベアボウの順に並べる", async () => {
    // Given

    // When
    const ids = await sortedIds([
      orderPreset({ id: "barebow", bow_type: "barebow" }),
      orderPreset({ id: "compound", bow_type: "compound" }),
      orderPreset({ id: "recurve", bow_type: "recurve" }),
    ]);

    // Then
    expect(ids).toEqual(["recurve", "compound", "barebow"]);
  });

  it("同じ種別・弓種の中では、距離の数が多い方を上に並べる", async () => {
    // Given

    // When
    const ids = await sortedIds([
      orderPreset({
        id: "one",
        distances: [{ position_key: "a", distance: 90 }],
      }),
      orderPreset({
        id: "two",
        distances: [
          { position_key: "a", distance: 30 },
          { position_key: "b", distance: 30 },
        ],
      }),
    ]);

    // Then
    expect(ids).toEqual(["two", "one"]);
  });

  it("距離の数が同じ場合は、並び順の先頭から見て距離が大きい方を上に並べ、距離未設定は最も小さいものとして扱う", async () => {
    // Given

    // When
    const ids = await sortedIds([
      orderPreset({
        id: "70-unset",
        distances: [
          { position_key: "a", distance: 70 },
          { position_key: "b", distance: null },
        ],
      }),
      orderPreset({
        id: "70-30",
        // 登録順ではなく並び順の先頭（position_keyの順）から比べる。
        distances: [
          { position_key: "b", distance: 30 },
          { position_key: "a", distance: 70 },
        ],
      }),
      orderPreset({
        id: "70-50",
        distances: [
          { position_key: "a", distance: 70 },
          { position_key: "b", distance: 50 },
        ],
      }),
    ]);

    // Then
    expect(ids).toEqual(["70-50", "70-30", "70-unset"]);
  });

  it("構成がすべて同じ場合は、作成日時が新しい方を上に並べる", async () => {
    // Given

    // When
    const ids = await sortedIds([
      orderPreset({ id: "older", created_at: "2026-09-01T00:00:00Z" }),
      orderPreset({ id: "newer", created_at: "2026-09-02T00:00:00Z" }),
    ]);

    // Then
    expect(ids).toEqual(["newer", "older"]);
  });
});

describe("presetsの並び: 取得した配列", () => {
  it("取得した配列を並べ替えない", async () => {
    // Given
    const records = [
      orderPreset({ id: "field", format: "field" }),
      orderPreset({ id: "outdoor", format: "outdoor" }),
    ];

    // When
    await orderedPresets(records);

    // Then
    expect(records.map((p) => p.id)).toEqual(["field", "outdoor"]);
  });
});
