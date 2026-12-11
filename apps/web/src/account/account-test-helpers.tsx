// アカウントの手続きを、境界(認証サービス、データベース、端末の消去、ページ遷移、時計、通信、概要の記録)の偽物で組む。手続きと画面のテストが使う。
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import type { DbResponse } from "@/server";
import {
  type AccountSummary,
  type AccountSummaryStore,
  createSession,
} from "@/session";
import {
  createFakeAuthenticator,
  FAKE_CURRENT_EMAIL,
  FAKE_USER_ID,
} from "@/session/fake-authenticator-test-helpers";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { AccountProvider } from "./account-context";
import {
  type Account,
  type AccountDependencies,
  createAccount,
} from "./create-account";

export const SITE_KEY = "site-key";

// 概要を端末に保つ記録の偽物。実物と同じく、書き込みと消去は購読者へ知らせる。読み出しは、記録の利用者の照合を含まない。
function createFakeAccountSummaryStore(initial: AccountSummary) {
  let current: AccountSummary | null = initial;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    read: vi.fn(() => current),
    write: vi.fn((summary: AccountSummary) => {
      current = summary;
      notify();
    }),
    clear: vi.fn(() => {
      current = null;
      notify();
    }),
    subscribe: vi.fn((listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
  } satisfies AccountSummaryStore;
}

// データベースの応答。成功は空の応答、失敗はエラーの本文を持つ応答。
export const DB_OK: DbResponse = { data: null, error: null, status: 204 };
export function dbError(
  message: string,
  status = 400,
  code = "P0001",
): DbResponse {
  return { data: null, error: { code, message }, status };
}

// 既定は、オンライン、認証サービスの操作は成功(利用者"user-1")、データベースの関数は成功、消去は成功。
// stored: 端末の概要の記録(既定は、サインインの通知が書いた利用者"user-1"の概要)。reading: 認証サービスから読み直す概要。here: 今の場所。
// セッションは実物で、認証サービスの偽物の上で動く(サインアウトと退会の完了は、遷移まで本物の手順を通る)。
export function createAccountHarness({
  offline = false,
  stored = { userId: FAKE_USER_ID, email: FAKE_CURRENT_EMAIL, google: null },
  reading = null,
  here = "/rounds#settings/account",
}: {
  offline?: boolean;
  stored?: AccountSummary;
  reading?: AccountSummary | null;
  here?: string;
} = {}) {
  const fake = createFakeAuthenticator({ account: reading });
  const summaries = createFakeAccountSummaryStore(stored);
  const clock = createManualClock();
  const connectivity = createFakeConnectivity(offline);
  const page = createFakePageNavigation({ here });
  const session = createSession({
    authenticator: fake.authenticator,
    pageNavigation: page.pageNavigation,
    recordUser: () => FAKE_USER_ID,
    identity: { write: () => {} },
    clock,
    connectivity,
  });
  const rpc = vi.fn(async (_name: string, _args: object) => DB_OK);
  const eraseUser = vi.fn(async (_userId: string): Promise<void> => {});
  const account: Account = createAccount({
    authenticator: fake.authenticator,
    summaries,
    session,
    eraseUser,
    database: { rpc } as unknown as AccountDependencies["database"],
    pageNavigation: page.pageNavigation,
    clock,
    connectivity,
    siteKey: SITE_KEY,
  });
  return {
    account,
    authenticator: fake.authenticator,
    authState: fake.state,
    summaries,
    clock,
    connectivity,
    page,
    rpc,
    eraseUser,
  };
}

// アカウントの文脈と文言で包んで描く。
export function renderWithAccount(account: Account, ui: ReactNode) {
  return render(<AccountProvider account={account}>{ui}</AccountProvider>, {
    wrapper: IntlTestProvider,
  });
}
