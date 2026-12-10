import { vi } from "vitest";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import { createFakePageNavigation } from "@/lib/page-navigation/fake-page-navigation-test-helpers";
import type { SessionStatus } from "../domain/auth-change";
import type { SignInChange } from "./auth-changes";
import type { CallResult } from "./call-result";
import {
  type AccountDeletionResult,
  type CurrentAccountResult,
  createDeleteAccount,
} from "./delete-account";
import { createSession, type SessionReading } from "./session";

const accepted: CallResult = { kind: "accepted" };

// アカウント削除の手続きと、それが完了に使う実物のセッションを、境界(認証サービス、データベース、端末の消去、ページ遷移、時計、通信)の偽物で組む。
// 認証サービスの偽物は、サインインの状態を持ち、この端末のサインインを終えると未認証にする。
// 既定は、OTP確認が成功(利用者"user-1")、削除が成功、消去が成功。
export function createDeleteAccountHarness({
  offline = false,
  here = "/rounds#settings/account/delete-account",
}: {
  offline?: boolean;
  here?: string;
} = {}) {
  const state: { status: SessionStatus } = { status: "authenticated" };
  const readingOf = (): SessionReading =>
    state.status === "authenticated"
      ? { status: "authenticated", userId: "user-1" }
      : { status: state.status };
  const authenticator = {
    readCurrentAccount: vi.fn(
      async (): Promise<CurrentAccountResult> => ({
        kind: "current",
        userId: "user-1",
        email: "archer@example.test",
      }),
    ),
    sendCode: vi.fn(async (): Promise<CallResult> => accepted),
    verifyCode: vi.fn(
      async (): Promise<import("./email-otp").CodeVerification> => ({
        kind: "verified",
      }),
    ),
    readSession: vi.fn(async (_options?: { refresh?: boolean }) => readingOf()),
    signOutHere: vi.fn(async (): Promise<CallResult> => {
      state.status = "unauthenticated";
      return accepted;
    }),
    discardHere: vi.fn(async (): Promise<CallResult> => {
      state.status = "unauthenticated";
      return accepted;
    }),
    subscribe: vi.fn((_listener: (change: SignInChange) => void) => () => {}),
  };
  const account = {
    delete: vi.fn(
      async (): Promise<AccountDeletionResult> => ({ kind: "deleted" }),
    ),
  };
  // 端末の記録の消去。本番と同じく、記録の種類ごとに2つ渡す。
  const eraser = {
    erase: vi.fn(async (_userId: string): Promise<void> => {}),
    eraseSecond: vi.fn(async (_userId: string): Promise<void> => {}),
  };
  const clock = createManualClock();
  const connectivity = createFakeConnectivity(offline);
  const page = createFakePageNavigation({ here });
  const session = createSession({
    clock,
    authenticator,
    pageNavigation: page.pageNavigation,
    recordUser: { isRecordUser: (userId: string) => userId === "user-1" },
    identity: { write: () => {} },
    connectivity,
  });
  const deleteAccount = createDeleteAccount({
    authenticator,
    account,
    erase: [eraser.erase, eraser.eraseSecond],
    session,
    clock,
    connectivity,
  });
  return {
    deleteAccount,
    session,
    authenticator,
    account,
    eraser,
    clock,
    connectivity,
    page,
  };
}
