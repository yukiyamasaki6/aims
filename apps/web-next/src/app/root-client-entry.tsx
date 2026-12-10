"use client";

import { NextIntlClientProvider } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { AccountProvider, createAccount } from "@/account";
import { createContentFetcher } from "@/action";
import { createClosedNoticeStore, NoticeBanner, notices } from "@/content";
import { createHistory, HistoryProvider } from "@/history";
import { intlConfig } from "@/i18n";
import { createRounds, RoundsProvider } from "@/rounds";
import { SW_PATH } from "@/routes";
import { createClient, createDatabase } from "@/server";
import {
  createAuthenticator,
  createLocalIdentity,
  createSession,
  SessionProvider,
} from "@/session";
import {
  AppLinkProvider,
  createBrowserPageNavigation,
  createBrowserServiceWorker,
  createUpdateActivation,
  useAppHeight,
} from "@/shell";
import {
  createBrowserClock,
  createBrowserConnectivity,
  createBrowserUniqueIds,
  createBrowserVisibility,
} from "@/signals";
import { createStorage } from "@/storage";
import { createTeams, TeamsProvider } from "@/teams";

// 土台の実装。生成は副作用を持たない(事前描画でも生成でき、実行環境の大域の名前には、使うときに初めて触る)。
function composeFoundation() {
  const storage = createStorage();
  const clock = createBrowserClock();
  const connectivity = createBrowserConnectivity();
  const authenticator = createAuthenticator(createClient);
  return {
    storage,
    clock,
    connectivity,
    pageNavigation: createBrowserPageNavigation(),
    authenticator,
    localIdentity: createLocalIdentity({ storage, changes: authenticator }),
    // 通信が要る操作の手続き。サインインの読取りはセッションの持ち主(認証)が渡す。
    content: createContentFetcher({
      sessionReader: authenticator,
      connectivity,
      clock,
    }),
  };
}

type Foundation = ReturnType<typeof composeFoundation>;

// チームとラウンドの記録と履歴、新しい版への切替。
function composeRecords(base: Foundation) {
  const { storage, clock, connectivity, pageNavigation, content } = base;
  const teams = createTeams({
    database: createDatabase<"teams">(),
    content,
    pageNavigation,
    connectivity,
  });
  // 退会のときの端末の記録の消去は、生成のときに保存の登録表へ登録する。
  const rounds = createRounds({
    storage,
    identity: base.localIdentity,
    content,
    database: createDatabase<"rounds">(),
    sessionReader: base.authenticator,
    connectivity,
    visibility: createBrowserVisibility(),
    clock,
    ids: createBrowserUniqueIds(),
    teams,
    pageNavigation,
  });
  const history = createHistory({
    storage,
    identity: base.localIdentity,
    content,
    database: createDatabase<"history">(),
    pageNavigation,
    connectivity,
    clock,
    teams,
    rounds,
  });
  // 新しい版への切替。ページを読み込む前に、記録の保存の完了を待つ。保存の形式を上げる版が別のタブで開いたら、新しい版で読み込み直す。
  const activation = createUpdateActivation({
    host: createBrowserServiceWorker(SW_PATH),
    settled: rounds.settled,
    navigation: pageNavigation,
  });
  rounds.onOutdated(activation.reloadToLatest);
  return { teams, rounds, history, activation };
}

// アプリで1つの部品を、1度だけ生成して結ぶ。
function composeApp() {
  const base = composeFoundation();
  const { storage, clock, connectivity, pageNavigation, localIdentity } = base;
  const { teams, rounds, history, activation } = composeRecords(base);
  // セッションの「記録の利用者か」の確認は、記録の持ち主の利用者で行う。
  const session = createSession({
    authenticator: base.authenticator,
    pageNavigation,
    recordUser: rounds.user,
    identity: localIdentity,
    clock,
    connectivity,
  });

  return {
    session,
    account: createAccount({
      authenticator: base.authenticator,
      summaries: localIdentity.summaries,
      session,
      // 退会の成功を知ったときの端末の記録の消去。
      eraseUser: storage.eraseUser,
      database: createDatabase<"account">(),
      pageNavigation,
      clock,
      connectivity,
      siteKey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "",
    }),
    teams,
    rounds,
    history,
    closedNotices: createClosedNoticeStore(storage),
    // アプリの中のリンクの移動。新しい版へ替わっていれば、保存を待ってからページ全体を読み込む。
    follow: activation.follow,
    // 記録の利用者(この文書の間、変わらない)を端末の識別情報から決めて記録を始めてから、識別情報の追従と、版の切替の見張りを始める。追従をやめる関数を返す。
    start: () => {
      rounds.start(localIdentity.read());
      activation.start();
      return localIdentity.start();
    },
  };
}

// ルートレイアウトはサーバー専用のexport(メタデータ)を持ち、クライアントの処理を持てないため、この入口が起動地点の代わりに、アプリで1度だけ動く部品を生成して始め、アプリの全体を包む。
// 端末の識別情報の記録は、サインイン(新規登録を含む)を含む全ページで有効にする。
export function RootClientEntry({ children }: { children: ReactNode }) {
  const [app] = useState(composeApp);
  // アプリ全体の領域の高さ(根の枠が決める)を、スタンドアロンでは実測の可視の高さに合わせる。
  useAppHeight();
  useEffect(() => app.start(), [app]);

  return (
    <NextIntlClientProvider {...intlConfig}>
      <SessionProvider session={app.session}>
        <AccountProvider account={app.account}>
          <TeamsProvider teams={app.teams}>
            <RoundsProvider rounds={app.rounds}>
              <HistoryProvider history={app.history}>
                <NoticeBanner notices={notices} closedStore={app.closedNotices}>
                  <AppLinkProvider follow={app.follow}>
                    {children}
                  </AppLinkProvider>
                </NoticeBanner>
              </HistoryProvider>
            </RoundsProvider>
          </TeamsProvider>
        </AccountProvider>
      </SessionProvider>
    </NextIntlClientProvider>
  );
}
