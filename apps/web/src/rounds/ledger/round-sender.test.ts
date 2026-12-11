import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/database-types";
import { createDatabase, type DbResponse } from "@/server";
import type { SyncOperation } from "../rules";
import { distanceCreated } from "../rules/round-op-test-helpers";
import { IDLE_STREAM, launchNext, type OutboxItem } from "./core";
import { createRoundSender, type RoundWriteDatabase } from "./round-sender";
import samples from "./samples/write-requests.json";

type Sample = (typeof samples.cases)[number];

// 呼出しを記録し、決まった応答を返す接続(見本を採ったときと同じ形)。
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

// 見本の変更の列から、送信の組の規則で、1回の要求のまとまりを作る。
function batchOf(sample: Sample): readonly OutboxItem[] {
  const stream = { ...IDLE_STREAM, solo: new Set(sample.input.solo) };
  return launchNext(stream, outboxOf(sample.input.outbox))?.flight
    .entries as readonly OutboxItem[];
}

describe("記録の送信", () => {
  describe("書き込み8種(見本)", () => {
    it.each(samples.cases.map((sample) => [sample.name, sample] as const))(
      "%s：同じ変更の列から同じまとまりを作り、同じ関数の名前と引数で送り、応答から同じ結果を作る",
      async (_name, sample) => {
        // Given
        const { database, calls } = recordingDatabase(
          sample.response as DbResponse,
        );
        const batch = batchOf(sample);

        // When
        const outcome = await createRoundSender(database).send(batch);

        // Then
        expect(batch.map(({ eventId }) => eventId)).toEqual(
          sample.input.batchEventIds,
        );
        expect(calls).toEqual(sample.requests);
        expect(outcome).toEqual(sample.outcome);
      },
    );

    it.each(
      samples.responseReading.map(
        (reading) => [reading.name, reading] as const,
      ),
    )("応答の読み方の%s：見本と同じ結果にする", async (_name, reading) => {
      // Given
      const sample = samples.cases.find((candidate) =>
        candidate.input.outbox.some(
          ({ eventId }) => eventId === reading.inputEventId,
        ),
      ) as Sample;
      const { database } = recordingDatabase(reading.response as DbResponse);

      // When
      const outcome = await createRoundSender(database).send(batchOf(sample));

      // Then
      expect(outcome).toEqual(reading.outcome);
    });
  });

  describe("矢のまとまりの応答", () => {
    it("要素の1つでも形が違えば、種類の分からない失敗にする", async () => {
      // Given
      const sample = samples.cases.find(
        (candidate) =>
          candidate.name === "record_shots（同じ距離の3本を1回で送る）",
      ) as Sample;
      const response = sample.response as DbResponse<unknown[]>;
      const { database } = recordingDatabase({
        ...response,
        data: (response.data ?? []).map((item, index) =>
          index === 1 ? { applied_fields: null } : item,
        ),
      });

      // When
      const outcome = await createRoundSender(database).send(batchOf(sample));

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
