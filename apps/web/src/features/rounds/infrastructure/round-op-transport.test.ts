import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseGateway } from "@/lib/supabase/contract/database";
import type { SendOutcome } from "../application/operation-sending";
import {
  distanceCreated,
  distanceDisabled,
  distanceUpdated,
  roundCreated,
  roundDisabled,
  roundUpdated,
  shooterAdded,
  shotCleared,
  shotRecorded,
} from "../domain/round-op-test-helpers";
import type { SyncOperation } from "../domain/sync-events";
import { createRoundOpTransport } from "./round-op-transport";
import type { RoundsDbSchema } from "./rounds-db-schema";

// 書き込みのRPCの境界を、呼び出しを記録して応答を返すゲートウェイで模す。
const client = vi.hoisted(() => ({ rpc: vi.fn() }));

const database: DatabaseGateway<RoundsDbSchema> = {
  select: async () => {
    throw new Error("書き込みは問い合わせを使わない");
  },
  selectRpc: async () => {
    throw new Error("書き込みは関数の問い合わせを使わない");
  },
  update: async () => {
    throw new Error("書き込みは更新を使わない");
  },
  delete: async () => {
    throw new Error("書き込みは削除を使わない");
  },
  rpc: client.rpc,
};

function sendRoundBatch(request: {
  entries: { eventId: string; operation: SyncOperation }[];
}): Promise<SendOutcome> {
  return createRoundOpTransport(database).send(request.entries);
}

function flight(...operations: SyncOperation[]) {
  return {
    entries: operations.map((operation) => ({
      eventId: operation.eventId,
      operation,
    })),
  };
}

const resultJson = (revision: number | null = 5) => ({
  revision,
  applied: revision !== null,
  applied_fields: revision === null ? [] : null,
  rejected_fields: [],
  reason: revision === null ? "UNFIT" : null,
});

const resultOf = (revision: number | null = 5) => ({
  revision,
  applied: revision !== null,
  appliedFields: revision === null ? [] : null,
  hasRejectedFields: false,
});

beforeEach(() => {
  vi.clearAllMocks();
  client.rpc.mockResolvedValue({
    data: resultJson(),
    error: null,
    status: 200,
  });
});

describe("createRoundOpTransport", () => {
  it.each([
    ["update_round", roundUpdated()],
    ["disable_round", roundDisabled()],
    ["create_distance", distanceCreated()],
    ["update_distance", distanceUpdated()],
    ["disable_distance", distanceDisabled()],
    ["add_round_shooter", shooterAdded()],
  ])("単独の操作は%sで送り、判定結果を返す", async (rpc, operation) => {
    // Given

    // When
    const outcome = await sendRoundBatch(flight(operation));

    // Then
    expect(outcome).toEqual({ ok: true, results: [resultOf()] });
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc.mock.calls[0]?.[0]).toBe(rpc);
  });

  describe("ラウンドの作成", () => {
    it("create_roundへ距離と射手1の操作のIDを含めて送り、作成者は送らず、jsonbの返りを判定結果として返す", async () => {
      // Given
      client.rpc.mockResolvedValue({
        data: resultJson(1),
        error: null,
        status: 200,
      });

      // When
      const outcome = await sendRoundBatch(flight(roundCreated()));

      // Then
      expect(outcome).toEqual({ ok: true, results: [resultOf(1)] });
      expect(client.rpc).toHaveBeenCalledWith("create_round", {
        p_round_event_id: "e-round-created",
        p_id: "round-1",
        p_name: "",
        p_date: "2026-09-29",
        p_format: "indoor",
        p_bow_type: "compound",
        p_shooter_event_id: "e-created-shooter",
        p_distances: [
          {
            distance_event_id: "e-created-d-1",
            id: "d-1",
            position_key: "a",
            distance: 18,
            is_marked: true,
            total_ends: 10,
            arrows_per_end: 3,
            target_face_id: "face-1",
          },
        ],
      });
    });

    it("形の不正な返りは、不正な応答として扱う", async () => {
      // Given
      client.rpc.mockResolvedValue({
        data: "round-1",
        error: null,
        status: 200,
      });

      // When
      const outcome = await sendRoundBatch(flight(roundCreated()));

      // Then
      expect(outcome.ok).toBe(false);
    });
  });

  it("矢1件の記録は、マス(距離・エンド・番号)と点数と射手番号を、矢のIDと射手の利用者IDを送らずにrecord_shotsへ送る", async () => {
    // Given
    client.rpc.mockResolvedValue({
      data: [resultJson(7)],
      error: null,
      status: 200,
    });

    // When
    const outcome = await sendRoundBatch(flight(shotRecorded()));

    // Then
    expect(outcome).toEqual({ ok: true, results: [resultOf(7)] });
    expect(client.rpc).toHaveBeenCalledWith("record_shots", {
      p_shots: [
        {
          shot_event_id: "e-shot-recorded",
          distance_id: "d-1",
          end_number: 1,
          shot_number: 1,
          score_str: "10",
          score_int: 10,
          shooter_number: 1,
        },
      ],
    });
  });

  it("射手の追加は、操作のIDとラウンドと数値の番号でadd_round_shooterを1回呼び、revisionの無い成功を適用された結果にする", async () => {
    // Given
    client.rpc.mockResolvedValue({
      data: { revision: null, applied: true, reason: null },
      error: null,
      status: 200,
    });

    // When
    const outcome = await sendRoundBatch(flight(shooterAdded(2147483647)));

    // Then
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith("add_round_shooter", {
      p_event_id: "e-shooter-added",
      p_round_id: "round-1",
      p_shooter_number: 2147483647,
    });
    expect(outcome).toEqual({
      ok: true,
      results: [
        {
          revision: null,
          applied: true,
          appliedFields: null,
          hasRejectedFields: false,
        },
      ],
    });
  });

  it.each(["MISSING", "DISABLED"])(
    "射手の追加の%sの返りは、適用されない結果にする",
    async (reason) => {
      // Given
      client.rpc.mockResolvedValue({
        data: { revision: null, applied: false, reason },
        error: null,
        status: 200,
      });

      // When
      const outcome = await sendRoundBatch(flight(shooterAdded()));

      // Then
      expect(outcome).toMatchObject({
        ok: true,
        results: [{ revision: null, applied: false }],
      });
    },
  );

  it("矢の束は1回のRPCへ列の順で詰め、マスで指し、各矢の射手番号を数値で送り、矢のIDは送らず、revisionを同じ順で返す", async () => {
    // Given
    client.rpc.mockResolvedValue({
      data: [resultJson(2), resultJson(3), resultJson(4)],
      error: null,
      status: 200,
    });

    // When
    const outcome = await sendRoundBatch(
      flight(
        shotRecorded({ eventId: "a", shooterNumber: 1 }),
        shotRecorded({ eventId: "b", shotNumber: 2, shooterNumber: 2 }),
        shotRecorded({
          eventId: "c",
          shotNumber: 3,
          shooterNumber: 2147483647,
        }),
      ),
    );

    // Then
    expect(outcome).toEqual({
      ok: true,
      results: [resultOf(2), resultOf(3), resultOf(4)],
    });
    const [, { p_shots }] = client.rpc.mock.calls[0];
    expect(p_shots).toEqual([
      expect.objectContaining({ shot_event_id: "a" }),
      expect.objectContaining({ shot_event_id: "b" }),
      expect.objectContaining({ shot_event_id: "c" }),
    ]);
    expect(
      p_shots.map((shot: { shot_number: number }) => shot.shot_number),
    ).toEqual([1, 2, 3]);
    expect(
      p_shots.map((shot: { shooter_number: number }) => shot.shooter_number),
    ).toEqual([1, 2, 2147483647]);
    for (const shot of p_shots) {
      expect(shot).not.toHaveProperty("shooter_id");
      expect(shot).not.toHaveProperty("shot_id");
    }
  });

  it("矢の記録の応答の効いた項目と効かなかった項目を、判定結果へ写す", async () => {
    // Given
    client.rpc.mockResolvedValue({
      data: [
        {
          revision: 3,
          applied: true,
          applied_fields: ["score", "shooter_number"],
          rejected_fields: [{ field: "score", reason: "UNFIT" }],
        },
      ],
      error: null,
      status: 200,
    });

    // When
    const outcome = await sendRoundBatch(flight(shotRecorded()));

    // Then
    expect(outcome).toEqual({
      ok: true,
      results: [
        {
          revision: 3,
          applied: true,
          appliedFields: ["score", "shooter_number"],
          hasRejectedFields: true,
        },
      ],
    });
  });

  it("取り消しの束は、マスをclear_shotsへ送り、矢のIDと射手は送らない", async () => {
    // Given
    client.rpc.mockResolvedValue({
      data: [resultJson(4), resultJson(5)],
      error: null,
      status: 200,
    });

    // When
    const outcome = await sendRoundBatch(
      flight(
        shotCleared({ eventId: "a" }),
        shotCleared({ eventId: "b", shotNumber: 2 }),
      ),
    );

    // Then
    expect(outcome).toEqual({ ok: true, results: [resultOf(4), resultOf(5)] });
    expect(client.rpc).toHaveBeenCalledWith("clear_shots", {
      p_shots: [
        {
          shot_event_id: "a",
          distance_id: "d-1",
          end_number: 1,
          shot_number: 1,
        },
        {
          shot_event_id: "b",
          distance_id: "d-1",
          end_number: 1,
          shot_number: 2,
        },
      ],
    });
  });

  it("取り消し1件はclear_shotsへ送る", async () => {
    // Given
    client.rpc.mockResolvedValue({
      data: [resultJson(4)],
      error: null,
      status: 200,
    });

    // When
    await sendRoundBatch(flight(shotCleared()));

    // Then
    expect(client.rpc.mock.calls[0]?.[0]).toBe("clear_shots");
  });

  it("update_roundへ、状態をp_changesのstatusで送り、他の項目は含めない", async () => {
    // Given
    // When
    await sendRoundBatch(
      flight(roundUpdated({ changes: { status: "completed" } })),
    );

    // Then
    expect(client.rpc.mock.calls[0]?.[0]).toBe("update_round");
    expect(client.rpc.mock.calls[0]?.[1].p_changes).toEqual({
      status: "completed",
    });
  });

  it("update_roundへ、変えた項目だけをp_changesで送る", async () => {
    // Given
    // When
    await sendRoundBatch(
      flight(
        roundUpdated({
          changes: { roundDate: "2026-10-01", bowType: "compound" },
        }),
      ),
    );

    // Then
    expect(client.rpc.mock.calls[0]?.[1]).toMatchObject({
      p_changes: { date: "2026-10-01", bow_type: "compound" },
    });
    expect(client.rpc.mock.calls[0]?.[1].p_changes).not.toHaveProperty("name");
  });

  it("update_distanceへ、変えた項目だけをp_changesで送る", async () => {
    // Given
    // When
    await sendRoundBatch(
      flight(
        distanceUpdated({
          changes: {
            distance: null,
            isMarked: false,
            config: { totalEnds: 12, arrowsPerEnd: 3, targetFaceId: "f" },
          },
        }),
      ),
    );

    // Then
    expect(client.rpc.mock.calls[0]?.[1]).toMatchObject({
      p_changes: {
        distance: null,
        is_marked: false,
        config: { total_ends: 12, arrows_per_end: 3, target_face_id: "f" },
      },
    });
  });

  it("効かなかった操作は、revisionなしの判定結果として返す", async () => {
    // Given
    client.rpc.mockResolvedValue({
      data: resultJson(null),
      error: null,
      status: 200,
    });

    // When
    const outcome = await sendRoundBatch(flight(distanceUpdated()));

    // Then
    expect(outcome).toEqual({ ok: true, results: [resultOf(null)] });
  });

  it("一部の項目だけが効いた操作は、効いた項目と拒否した項目を返す", async () => {
    // Given
    client.rpc.mockResolvedValue({
      data: {
        revision: 3,
        applied: true,
        applied_fields: ["name"],
        rejected_fields: [{ field: "format", reason: "INVARIANT" }],
        reason: null,
      },
      error: null,
      status: 200,
    });

    // When
    const outcome = await sendRoundBatch(flight(roundUpdated()));

    // Then
    expect(outcome).toEqual({
      ok: true,
      results: [
        {
          revision: 3,
          applied: true,
          appliedFields: ["name"],
          hasRejectedFields: true,
        },
      ],
    });
  });

  it("RPCがエラーを返せば、SQLSTATEを持つ失敗の種類を返す", async () => {
    // Given
    client.rpc.mockResolvedValue({
      data: null,
      error: { message: "拒否", code: "P0001" },
      status: 400,
    });

    // When
    const outcome = await sendRoundBatch(flight(roundUpdated()));

    // Then
    expect(outcome).toEqual({
      ok: false,
      failure: { cause: "rpc", code: "P0001" },
    });
  });

  it("矢の束のRPCがエラーを返せば、失敗を返す", async () => {
    // Given
    client.rpc.mockResolvedValue({
      data: null,
      error: { message: "拒否", code: "P0001" },
      status: 400,
    });

    // When
    const outcome = await sendRoundBatch(
      flight(
        shotRecorded({ eventId: "a" }),
        shotRecorded({ eventId: "b", shotNumber: 2 }),
      ),
    );

    // Then
    expect(outcome).toMatchObject({ ok: false });
  });

  it("矢1件のRPCがエラーを返せば、失敗を返す", async () => {
    // Given
    client.rpc.mockResolvedValue({
      data: null,
      error: { message: "拒否", code: "P0001" },
      status: 400,
    });

    // When
    const outcome = await sendRoundBatch(flight(shotCleared()));

    // Then
    expect(outcome).toMatchObject({ ok: false });
  });

  it.each([
    ["単独の操作が判定結果を返さない", flight(roundUpdated()), null],
    [
      "矢の束の件数が合わない",
      flight(
        shotRecorded({ eventId: "a" }),
        shotRecorded({ eventId: "b", shotNumber: 2 }),
      ),
      [resultJson(1)],
    ],
    [
      "矢の束が判定結果でない値を含む",
      flight(
        shotRecorded({ eventId: "a" }),
        shotRecorded({ eventId: "b", shotNumber: 2 }),
      ),
      [resultJson(1), "x"],
    ],
  ])("応答が不正なら、失敗として返す: %s", async (_name, request, data) => {
    // Given
    client.rpc.mockResolvedValue({ data, error: null, status: 200 });

    // When
    const outcome = await sendRoundBatch(request);

    // Then
    expect(outcome).toEqual({ ok: false, failure: { cause: "exception" } });
  });

  it("ゲートウェイが投げたら、そのまま投げる(手続きが例外の失敗にする)", async () => {
    // Given
    client.rpc.mockRejectedValue(new Error("接続できない"));

    // When
    const sending = sendRoundBatch(flight(roundUpdated()));

    // Then
    await expect(sending).rejects.toThrow("接続できない");
  });

  it("宣言していないRPCの名前と、必須の引数が欠けた呼び出しは、型の誤りになる", () => {
    // Given
    // 型の誤りがなくなると、@ts-expect-errorが誤りになり、型の検査(pnpm typecheck)が落ちる。
    // When
    const misuse = () => {
      // @ts-expect-error clear_shot は RoundsDbSchema に無い(名前の誤記)。
      database.rpc("clear_shot", { p_shots: [] });
      // @ts-expect-error clear_shots の必須の引数 p_shots が無い。
      database.rpc("clear_shots", {});
    };

    // Then
    expect(misuse).toBeTypeOf("function");
  });
});
