// DBに当てる検査(招待コードの発行の戻り値)。ローカルのSupabaseのデータのAPIに、利用者として当てる。`pnpm --filter web test:db`で走らせる。
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/database-types";
import { createDatabase } from "@/server";
import { signedInClient } from "@/server/local-supabase-test-helpers";
import { createMemberQueries, type MembershipDatabase } from "./member-queries";

const SEED_FACE_ID = "a1000000-0000-0000-0000-000000000001";

async function namedRound(client: SupabaseClient<Database>, userId: string) {
  const named = await client
    .from("users")
    .update({ name: "発行者" })
    .eq("id", userId);
  if (named.error) throw named.error;
  const roundId = randomUUID();
  const created = await client.rpc("create_round", {
    p_round_event_id: randomUUID(),
    p_id: roundId,
    p_name: "発行の検査",
    p_date: "2026-12-12",
    p_format: "field",
    p_bow_type: "recurve",
    p_distances: [
      {
        distance_event_id: randomUUID(),
        id: randomUUID(),
        position_key: "a",
        distance: null,
        is_marked: false,
        total_ends: 6,
        arrows_per_end: 6,
        target_face_id: SEED_FACE_ID,
      },
    ],
  });
  if (created.error) throw created.error;
  return roundId;
}

describe("ラウンドの招待コードの発行を、今のDBに当てる", () => {
  let client: SupabaseClient<Database>;
  let roundId: string;

  beforeAll(async () => {
    const signedIn = await signedInClient();
    client = signedIn.client;
    roundId = await namedRound(client, signedIn.userId);
  });

  it("発行は、コードと期限を返し、返した内容を読み取りでも読める", async () => {
    // Given
    const queries = createMemberQueries(
      createDatabase<"rounds">(() => client) as unknown as MembershipDatabase,
    );

    const start = Date.now();

    // When
    const issued = await queries.issueCode(roundId, 604800);
    const loaded = await queries.loadCode(roundId);

    // Then
    expect(issued).toEqual({
      status: "ok",
      data: {
        code: expect.stringMatching(/^[0-9A-Z]{12}$/),
        expiresAt: expect.any(String),
      },
    });
    expect(loaded).toEqual(issued);
    const expires = Date.parse(
      (issued.status === "ok" && issued.data.expiresAt) || "",
    );
    expect(Math.abs(expires - (start + 604_800_000))).toBeLessThan(60_000);
  });

  it("無効化は、ラウンドのIDだけを受け取り、コードを消す", async () => {
    // Given
    const queries = createMemberQueries(
      createDatabase<"rounds">(() => client) as unknown as MembershipDatabase,
    );

    // When
    const deleted = await queries.deleteCode(roundId);
    const loaded = await queries.loadCode(roundId);

    // Then
    expect(deleted).toEqual({ status: "ok", data: "done" });
    expect(loaded).toEqual({ status: "ok", data: null });
  });
});
