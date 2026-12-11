import type { BrowserContext } from "@playwright/test";

// ブラウザに保存されたセッション(localStorage)の読み取り。
// 名前は、SDKが接続先のURLのホスト名から作る。E2Eのアプリの接続先は`localhost`のアプリ自身を経由する(next.config.ts)。
export const AUTH_STORAGE_KEY = "sb-localhost-auth-token";

type StoredSession = {
  access_token: string;
  refresh_token: string;
  user: { id: string };
};

// 保存されたセッション。無ければnull。
export async function readStoredSession(
  context: BrowserContext,
): Promise<StoredSession | null> {
  const { origins } = await context.storageState();
  const value = origins
    .flatMap((origin) => origin.localStorage)
    .find(({ name }) => name === AUTH_STORAGE_KEY)?.value;
  return value ? JSON.parse(value) : null;
}

// 保存されたセッションのアクセストークン、更新トークン、利用者ID。
export async function readStoredTokens(context: BrowserContext) {
  const session = await readStoredSession(context);
  if (!session) throw new Error("no stored session");
  return {
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    userId: session.user.id,
  };
}

// アクセストークンのクレームのうち、最初の認証方法(`amr[0].method`)。パスワードなら`password`、認証コードなら`otp`。
export function authMethodOf(accessToken: string): string | undefined {
  return JSON.parse(
    Buffer.from(accessToken.split(".")[1], "base64url").toString("utf8"),
  ).amr?.[0]?.method;
}
