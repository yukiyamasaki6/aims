// アカウントの概要。設定の「メールアドレス」「Google認証」の行が示す値で、端末に記録して、オフラインでアクセストークンが切れていても表示する。

// 行に示すGoogleの手段。
export type GoogleIdentity = {
  // 認証サービスの手段のID(解除に使う)。
  readonly id: string;
  // Googleアカウントのメールアドレス。読めないときはnull。
  readonly email: string | null;
};

export type AccountSummary = {
  readonly userId: string;
  // アカウントのメールアドレス。読めないときはnull。
  readonly email: string | null;
  // 行に示すGoogleの手段。結び付いていなければnull。
  readonly google: GoogleIdentity | null;
};

// 認証サービスの手段の最小の形。
export type IdentityRecord = {
  readonly id: string;
  readonly provider: string;
  readonly email: string | null;
};

// 行に示すGoogleの手段を選ぶ。画面からは1つしか結び付けられない。直接の呼び出しで複数が結び付いていても、最初の1つを示す。
export function googleIdentityOf(
  identities: readonly IdentityRecord[],
): GoogleIdentity | null {
  const google = identities.find((identity) => identity.provider === "google");
  return google ? { id: google.id, email: google.email } : null;
}
