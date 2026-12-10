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
import type { PresetRecord, Presets } from "../rules";
import { seedTargetFace } from "../rules/target-face-test-helpers";
import { createReference, type PresetToSave } from "./reference";
import { ROUND_PRESET_SELECT, TARGET_FACE_SELECT } from "./reference-columns";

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
    clock,
  });
  return { reference, clock, identity, readSession, ...db };
}

// 端末の識別によらず、利用者の写しを、保存の名前と値の形のまま読む。
function storedOf(kind: "target-faces" | "presets", userId: string) {
  const raw = localStorage.getItem(`aims:reference:${kind}:${userId}`);
  return raw === null ? null : (JSON.parse(raw) as unknown);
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
      retry: true,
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
      const kept = setup();
      kept.reference.targetFaces.keep("user-1", [seedTargetFace("A1")]);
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

  it("サインインしていないときは、問い合わせずにerrorを返す", async () => {
    // Given
    const { reference, select } = setup({
      readings: [{ status: "unauthenticated" }],
    });

    // When
    const result = await reference.targetFaces.fetch();

    // Then
    expect(result).toEqual({ status: "error" });
    expect(select).not.toHaveBeenCalled();
  });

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
    reference.targetFaces.keep("user-1", [seedTargetFace("A1")]);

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
    reference.targetFaces.keep("user-1", [seedTargetFace("A1")]);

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

describe("記録の一括の取得のための、的の問い合わせ(query)と受け入れ(keep)", () => {
  it("queryは表target_facesを取得の列で問い合わせ、並べずに返し、写しを書かない", async () => {
    // Given
    const { reference, select } = setup({
      database: fakeDatabase({
        targetFaces: async () =>
          ok([seedTargetFace("A3"), seedTargetFace("A2")]),
      }),
    });

    // When
    const outcome = await reference.targetFaces.query();

    // Then
    expect(select).toHaveBeenCalledExactlyOnceWith({
      table: "target_faces",
      columns: TARGET_FACE_SELECT,
      retry: true,
    });
    expect(outcome.status === "ok" && idsOf(outcome.data)).toEqual([A3, A2]);
    expect(storedOf("target-faces", "user-1")).toBeNull();
  });

  it.each([
    ["通信失敗(状態0)", commFailed, { status: "comm-failure" }],
    ["エラー応答", rejected, { status: "failed" }],
  ] as const)(
    "queryは%sを、%sの種類で返す",
    async (_label, response, expected) => {
      // Given
      const { reference } = setup({
        database: fakeDatabase({ targetFaces: async () => response }),
      });

      // When
      const outcome = await reference.targetFaces.query();

      // Then
      expect(outcome).toEqual(expected);
    },
  );

  it("keepは一覧を並べて、渡した利用者の写しへ書き、並べた一覧を返す", () => {
    // Given
    const { reference } = setup({ identity: "user-device" });

    // When
    const kept = reference.targetFaces.keep("user-session", [
      seedTargetFace("A3"),
      seedTargetFace("A2"),
    ]);

    // Then
    expect(idsOf(kept)).toEqual([A2, A3]);
    expect(storedOf("target-faces", "user-session")).toEqual({
      shape: TARGET_FACE_SELECT,
      data: kept,
    });
    expect(storedOf("target-faces", "user-device")).toBeNull();
  });
});

describe("写しの通知(watch)", () => {
  it("写しを書いた種類の購読者だけに知らせ、解除した後は知らせない", async () => {
    // Given
    const { reference } = setup();
    const faces = vi.fn();
    const presets = vi.fn();
    const stopFaces = reference.targetFaces.watch(faces);
    reference.presets.watch(presets);

    // When
    await reference.targetFaces.fetch();
    stopFaces();
    reference.targetFaces.keep("user-1", []);
    await reference.presets.fetch();

    // Then
    expect(faces).toHaveBeenCalledTimes(1);
    expect(presets).toHaveBeenCalledTimes(1);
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
    expect(result).toBe("written");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("save_round_as_preset", {
      p_name: "練習用",
      p_format: "outdoor",
      p_bow_type: "recurve",
      p_distances: presetToSave.distances,
    });
  });

  it("削除は、表preset_roundsをidのeq1つで絞って1回削除する。対象の行が無い(行の判定で消せない場合を含む)応答でも、エラー無しならwrittenを返す", async () => {
    // Given
    const { reference, deleteCommand } = setup({
      database: fakeDatabase({ delete: async () => ok([]) }),
    });

    // When
    const result = await reference.deletePreset("preset-1");

    // Then
    expect(result).toBe("written");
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
    "%sの書き込みが成功すると、書き込みの後にプリセットの取り直しを始め、その完了を待たずにwrittenを返す",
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
      expect(result).toBe("written");
      expect(calls).toEqual(["write", "fetch"]);
    },
  );

  it.each(Writes)(
    "%sの書き込みに応答のエラーがあれば、failedを返し、取り直さない",
    async (_label, operation, run) => {
      // Given
      const { reference, select } = setup({
        database: fakeDatabase({ [operation]: async () => rejected }),
      });

      // When
      const result = await run(reference);
      await flush();

      // Then
      expect(result).toBe("failed");
      expect(select).not.toHaveBeenCalled();
    },
  );

  it.each(Writes)(
    "%sの書き込みが上限(FETCH_TIMEOUT_MS)までに終わらなければfailedを返し、その後に成功すると取り直しを始める",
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
      expect(await result).toBe("failed");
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
