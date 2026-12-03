import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createConfirmedUser } from "./auth";
import type { Credentials } from "./round-fixtures";
import { signInAsTestUser } from "./rounds";

// 利用者1人分のAPIの操作。クライアントは呼び出しの中で閉じる。
async function asUser<T>(
  credentials: Credentials,
  run: (supabase: SupabaseClient, userId: string) => Promise<T>,
): Promise<T> {
  const { supabase, userId } = await signInAsTestUser(
    credentials.email,
    credentials.password,
  );
  try {
    return await run(supabase, userId);
  } finally {
    await supabase.auth.stopAutoRefresh();
  }
}

// 画面を使わない相手の利用者を作る。
export async function createOtherUser(prefix: string): Promise<Credentials> {
  const credentials = {
    email: `${prefix}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}@aims.test`,
    password: `password-${prefix}`,
  };
  await createConfirmedUser(credentials);
  return credentials;
}

// 公開APIで、利用者の名前を決める。
export async function nameUser(
  credentials: Credentials,
  name: string,
): Promise<void> {
  await test.step("利用者の名前を準備する", () =>
    asUser(credentials, async (supabase, userId) => {
      const { error } = await supabase
        .from("users")
        .update({ name })
        .eq("id", userId);
      expect(error).toBeNull();
    }));
}

// 公開APIで、名前を決めた管理者がチームを作り、名前を決めたメンバーが招待コードで加入する。招待コードを返す。
export async function createTeam(
  admin: Credentials,
  name: string,
  members: Credentials[] = [],
): Promise<{ teamId: string; inviteCode: string }> {
  return test.step("チームを準備する", async () => {
    const team = await asUser(admin, async (supabase) => {
      const teamId = crypto.randomUUID();
      const created = await supabase.rpc("create_team", {
        p_id: teamId,
        p_name: name,
      });
      expect(created.error).toBeNull();
      const issued = await supabase.rpc("issue_team_invite_code", {
        p_team_id: teamId,
      });
      expect(issued.error).toBeNull();
      return { teamId, inviteCode: issued.data as string };
    });
    for (const member of members) {
      await asUser(member, async (supabase) => {
        const joined = await supabase.rpc("join_team", {
          p_invite_code: team.inviteCode,
        });
        expect(joined.error).toBeNull();
      });
    }
    return team;
  });
}

// 利用者が所属するチームの名前。
export async function teamNamesOf(credentials: Credentials): Promise<string[]> {
  return asUser(credentials, async (supabase) => {
    const { data, error } = await supabase.from("teams").select("name");
    expect(error).toBeNull();
    return (data ?? []).map((team) => team.name as string);
  });
}

// 公開APIで、管理者がメンバーを管理者にする。
export async function promoteToAdmin(
  admin: Credentials,
  teamId: string,
  member: Credentials,
): Promise<void> {
  await test.step("メンバーを管理者にする", async () => {
    const memberId = await asUser(member, async (_supabase, userId) => userId);
    await asUser(admin, async (supabase) => {
      const { error } = await supabase.rpc("set_team_member_role", {
        p_team_id: teamId,
        p_user_id: memberId,
        p_role: "admin",
      });
      expect(error).toBeNull();
    });
  });
}
