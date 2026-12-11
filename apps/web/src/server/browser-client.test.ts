import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  window.history.replaceState(null, "", "/");
  localStorage.clear();
});

// 同じ画面で1つの接続を持つため、ケースごとに読み込み直して新しい接続から確かめる。
async function freshCreateClient() {
  return (await import(".")).createClient;
}

describe("createClient", () => {
  it("同じ画面で取得する接続は同じ参照を返す", async () => {
    // Given
    const createClient = await freshCreateClient();

    // When
    const first = createClient();
    const second = createClient();

    // Then
    expect(second).toBe(first);
  });

  it("Googleでの認証を、検証子を使う方式(PKCE)で始める", async () => {
    // Given
    const createClient = await freshCreateClient();

    // When
    const { data } = await createClient().auth.signInWithOAuth({
      provider: "google",
      options: { skipBrowserRedirect: true },
    });

    // Then
    const url = new URL(data.url ?? "");
    expect(url.searchParams.get("code_challenge_method")).toBe("s256");
    expect(url.searchParams.get("code_challenge")).not.toBeNull();
  });

  it("URLの`code`を自動で交換しない", async () => {
    // Given
    // 検証子が無いと交換の前に失敗して要求が出ないため、先にGoogleの開始を行い、検証子を保存先へ置く。
    await (await freshCreateClient())().auth.signInWithOAuth({
      provider: "google",
      options: { skipBrowserRedirect: true },
    });
    vi.resetModules();
    const createClient = await freshCreateClient();
    const fetchMock = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(null, "", "/signin?code=x");

    // When
    await createClient().auth.getSession();

    // Then
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
