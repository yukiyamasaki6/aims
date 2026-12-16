import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/database-types";
import { createDatabase, type DbResponse } from "@/server";
import type { SyncOperation } from "../rules";
import {
  distanceCreated,
  roundUpdated,
  shotRecorded,
} from "../rules/round-op-test-helpers";
import type { OutboxItem } from "./core";
import { createRoundSender, type RoundWriteDatabase } from "./round-sender";

// 呼出しを記録し、決まった応答を返す接続。
function recordingDatabase(response: DbResponse | (() => never)) {
  const calls: { name: string; args: unknown }[] = [];
  const rpc = vi.fn(async (name: string, args: unknown) => {
    calls.push({ name, args: structuredClone(args) });
    return typeof response === "function" ? response() : response;
  });
  return { database: { rpc } as unknown as RoundWriteDatabase, calls };
}

const outboxOf = (operations: readonly unknown[]): OutboxItem[] =>
  (operations as SyncOperation[]).map((operation) => ({
    eventId: operation.eventId,
    operation,
  }));

const ok = (data: unknown): DbResponse => ({ data, error: null, status: 200 });

// 3本の矢のまとまり。
const threeShots = () =>
  outboxOf([
    shotRecorded({ eventId: "e-1", shotNumber: 1 }),
    shotRecorded({ eventId: "e-2", shotNumber: 2 }),
    shotRecorded({ eventId: "e-3", shotNumber: 3 }),
  ]);

describe("記録の送信", () => {
  describe("応答の読み方", () => {
    it.each([
      [
        "失敗(エラーのコード)",
        {
          data: null,
          error: { code: "P0001", message: "x" },
          status: 400,
        } as DbResponse,
        { ok: false, failure: { code: "P0001" } },
      ],
      [
        "効かなかった(applied=false、rejected_fieldsあり)",
        ok({
          applied: false,
          applied_fields: [],
          rejected_fields: ["config"],
          reason: "UNFIT",
        }),
        {
          ok: true,
          results: [
            { applied: false, appliedFields: [], hasRejectedFields: true },
          ],
        },
      ],
      [
        "形の不正(appliedが無い)",
        ok({ applied_fields: null }),
        { ok: false, failure: {} },
      ],
    ] as const)("%s：その結果にする", async (_name, response, expected) => {
      // Given
      const { database } = recordingDatabase(response);

      // When
      const outcome = await createRoundSender(database).send(
        outboxOf([roundUpdated()]),
      );

      // Then
      expect(outcome).toEqual(expected);
    });

    it("矢のまとまりの応答の件数が要求の件数と合わなければ、種類の分からない失敗にする", async () => {
      // Given
      const { database } = recordingDatabase(ok([]));

      // When
      const outcome = await createRoundSender(database).send(threeShots());

      // Then
      expect(outcome).toEqual({ ok: false, failure: {} });
    });

    it("矢のまとまりの応答は、要素の1つでも形が違えば、種類の分からない失敗にする", async () => {
      // Given
      const applied = {
        applied: true,
        applied_fields: ["score", "shooter_number"],
        rejected_fields: [],
        reason: null,
      };
      const { database } = recordingDatabase(
        ok([applied, { applied_fields: null }, applied]),
      );

      // When
      const outcome = await createRoundSender(database).send(threeShots());

      // Then
      expect(outcome).toEqual({ ok: false, failure: {} });
    });
  });

  describe("接続が投げたとき", () => {
    it("種類の分からない失敗にし、投げない", async () => {
      // Given
      const { database } = recordingDatabase(() => {
        throw new TypeError("Failed to fetch");
      });

      // When
      const outcome = await createRoundSender(database).send(
        outboxOf([distanceCreated()]),
      );

      // Then
      expect(outcome).toEqual({ ok: false, failure: {} });
    });
  });

  describe("ラウンドの持ち主の接続", () => {
    it('createDatabase<"rounds">()の接続で、未定の距離(null)を関数の引数のまま送る', async () => {
      // Given
      const fetchMock = vi.fn(
        async (_url: unknown, _init?: RequestInit) =>
          new Response(
            JSON.stringify({ applied: true, applied_fields: null }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      );
      const client = createClient<Database>("http://localhost:54321", "key", {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: fetchMock as unknown as typeof fetch },
      });
      const database = createDatabase<"rounds">(() => client);
      const operation = distanceCreated({ distance: null });

      // When
      const outcome = await createRoundSender(database).send(
        outboxOf([operation]),
      );

      // Then
      const [url, init] = fetchMock.mock.calls[0];
      expect(String(url)).toBe(
        "http://localhost:54321/rest/v1/rpc/create_distance",
      );
      expect(JSON.parse(String(init?.body))).toMatchObject({
        p_distance_event_id: operation.eventId,
        p_distance: null,
      });
      expect(outcome).toEqual({
        ok: true,
        results: [
          { applied: true, appliedFields: null, hasRejectedFields: false },
        ],
      });
    });
  });
});
