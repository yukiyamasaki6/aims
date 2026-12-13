// DBに当てる検査(チームの招待コードの発行の戻り値と、無期限の渡し方)。ローカルのSupabaseのデータのAPIに、利用者として当てる。`pnpm --filter web test:db`で走らせる。
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import type { Database } from "@/database-types";
import { createDatabase } from "@/server";
import { signedInClient } from "@/server/local-supabase-test-helpers";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createTeams } from "./teams";

describe("チームの招待コードの発行を、今のDBに当てる", () => {
  let client: SupabaseClient<Database>;
  let teamId: string;
  let teams: ReturnType<typeof createTeams>;

  beforeAll(async () => {
    const signedIn = await signedInClient();
    client = signedIn.client;
    const named = await client
      .from("users")
      .update({ name: "管理者" })
      .eq("id", signedIn.userId);
    if (named.error) throw named.error;
    const created = await client.rpc("create_team", { p_name: "発行の検査" });
    if (created.error) throw created.error;
    teamId = created.data;
    const connectivity = createFakeConnectivity();
    teams = createTeams({
      database: createDatabase<"teams">(() => client) as never,
      content: createContentFetcher({
        sessionReader: createFakeSignedInReader([
          { status: "authenticated", userId: signedIn.userId },
        ]).sessionReader,
        connectivity,
        clock: createManualClock(),
      }),
      pageNavigation: { go: () => {}, replace: () => {} },
      connectivity,
    });
  });

  it("無期限(null)の発行は、コードと期限null(無期限)を返し、保存と一致する", async () => {
    // Given

    // When
    const issued = await teams.issueInviteCode(teamId, null);
    const row = await client
      .from("team_invites")
      .select("code, expires_at")
      .eq("team_id", teamId)
      .single();

    // Then
    expect(issued).toMatchObject({
      status: "ok",
      data: { code: row.data?.code, expiresAt: null },
    });
    expect(row.data?.expires_at).toBeNull();
  });

  it("秒数を渡した発行は、その期限を返し、保存と一致する", async () => {
    // Given
    await client.rpc("delete_team_invite_code", { p_team_id: teamId });
    const start = Date.now();

    // When
    const issued = await teams.issueInviteCode(teamId, 3600);
    const row = await client
      .from("team_invites")
      .select("code, expires_at")
      .eq("team_id", teamId)
      .single();

    // Then
    expect(issued).toMatchObject({
      status: "ok",
      data: { code: row.data?.code, expiresAt: row.data?.expires_at },
    });
    const expires = Date.parse(row.data?.expires_at ?? "");
    expect(Math.abs(expires - (start + 3_600_000))).toBeLessThan(60_000);
  });
});
