// 認証の操作(Authenticator)の偽物。セッション、アカウントの手続き、記録のテストが、認証サービスの境界を差し替えるのに使う。
import { vi } from "vitest";
import type { SessionReading } from "@/action";
import type { AccountSummary } from "./account-summary";
import type {
  Authenticator,
  CallResult,
  CodeVerification,
  CurrentAccountResult,
  EmailChangeConfirmResult,
  EmailChangeRequestResult,
  SignInChange,
} from "./auth-operations";

const accepted: CallResult = { kind: "accepted" };

export const FAKE_USER_ID = "user-1";
export const FAKE_EMAIL = "archer@example.test";
export const FAKE_CURRENT_EMAIL = "current@example.com";

// 偽物の利用者の状態。サインインの状態の読み取りは、この値から作る。
type FakeAuthState = { status: SessionReading["status"]; userId: string };

// 全ての操作をvi.fnで持つ偽物。テストが`mockResolvedValueOnce`などで替える。既定は次のとおり。
// - サインインの状態の読み取り：stateの状態(既定は認証済みの"user-1")。
// - この端末のサインアウト(signOutHere)・保存先の削除(discardHere)：stateを未認証にして、受け付けられた。
// - 購読：登録した聞き手へ`emit`で通知を届ける。解除は`unsubscribe`で観測できる。
// - コードの送付と確認、メールアドレスの変更、Google：成功(確認は一方だけの確認)。今の利用者の読み取りは、"user-1"と`FAKE_EMAIL`。
// - アカウントの読み直し(readAccount)：渡した概要(既定はnull)。
export function createFakeAuthenticator(
  options: { account?: AccountSummary | null } = {},
) {
  const state: FakeAuthState = {
    status: "authenticated",
    userId: FAKE_USER_ID,
  };
  const listeners = new Set<(change: SignInChange) => void>();
  const unsubscribe = vi.fn();
  const readingOf = (): SessionReading =>
    state.status === "authenticated"
      ? { status: "authenticated", userId: state.userId }
      : { status: state.status };
  const end = async (): Promise<CallResult> => {
    state.status = "unauthenticated";
    return accepted;
  };
  const authenticator = {
    readSession: vi.fn(
      async (_options?: { refresh?: boolean }): Promise<SessionReading> =>
        readingOf(),
    ),
    subscribe: vi.fn((listener: (change: SignInChange) => void) => {
      listeners.add(listener);
      return () => {
        unsubscribe();
        listeners.delete(listener);
      };
    }),
    signOutHere: vi.fn(end),
    discardHere: vi.fn(end),
    sendCode: vi.fn(
      async (_request: {
        email: string;
        captchaToken: string;
        shouldCreateUser: boolean;
      }): Promise<CallResult> => accepted,
    ),
    verifyCode: vi.fn(
      async (_request: {
        email: string;
        code: string;
      }): Promise<CodeVerification> => ({ kind: "verified" }),
    ),
    readCurrentAccount: vi.fn(
      async (): Promise<CurrentAccountResult> => ({
        kind: "current",
        userId: state.userId,
        email: FAKE_EMAIL,
      }),
    ),
    requestEmailChange: vi.fn(
      async (_request: {
        newEmail: string;
      }): Promise<EmailChangeRequestResult> => ({
        kind: "accepted",
        currentEmail: FAKE_CURRENT_EMAIL,
      }),
    ),
    confirmEmailChange: vi.fn(
      async (_request: {
        email: string;
        code: string;
      }): Promise<EmailChangeConfirmResult> => ({ kind: "partial" }),
    ),
    resendEmailChangeCode: vi.fn(
      async (_request: {
        email: string;
        captchaToken: string;
      }): Promise<CallResult> => accepted,
    ),
    startGoogleSignIn: vi.fn(
      async (_request: { returnPath: string }): Promise<CallResult> => accepted,
    ),
    exchangeGoogleCode: vi.fn(
      async (_code: string): Promise<CallResult> => accepted,
    ),
    startGoogleLink: vi.fn(
      async (_request: { returnPath: string }): Promise<CallResult> => accepted,
    ),
    readAccount: vi.fn(
      async (): Promise<AccountSummary | null> => options.account ?? null,
    ),
    unlinkGoogle: vi.fn(async (_identityId: string): Promise<boolean> => true),
  } satisfies Authenticator;
  return {
    authenticator,
    state,
    unsubscribe,
    // 購読している聞き手の全てへ、サインインの変化を届ける。
    emit(change: SignInChange) {
      for (const listener of [...listeners]) listener(change);
    },
  };
}
