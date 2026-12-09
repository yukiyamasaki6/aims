import { vi } from "vitest";
import type { AccountSummary } from "../domain/account-summary";
import type { CallResult } from "./call-result";
import type {
  EmailIdentityPreparation,
  LinkGoogleAuthenticator,
} from "./link-google";

const accepted: CallResult = { kind: "accepted" };

// Googleの追加・解除の認証の偽物。結果は既定で成功し、読み直しは渡した概要(読めないときはnull)を返す。テストが`mockResolvedValue`などで替える。
export function createFakeLinkGoogleAuthenticator(
  reading: AccountSummary | null,
) {
  return {
    startGoogleLink: vi.fn(
      async (_request: { returnPath: string }): Promise<CallResult> => accepted,
    ),
    readAccount: vi.fn(async (): Promise<AccountSummary | null> => reading),
    unlinkGoogle: vi.fn(async (_identityId: string): Promise<boolean> => true),
  } satisfies LinkGoogleAuthenticator;
}

// メールの手段の準備の偽物。結果は既定で成功。
export function createFakeEmailIdentityPreparation() {
  return {
    ensure: vi.fn(async (): Promise<boolean> => true),
  } satisfies EmailIdentityPreparation;
}
