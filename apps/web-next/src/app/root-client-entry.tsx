"use client";

import { NextIntlClientProvider } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { AccountProvider, createAccount } from "@/account";
import { createContentFetcher } from "@/action";
import { createClosedNoticeStore, NoticeBanner, notices } from "@/content";
import { intlConfig } from "@/i18n";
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
  useAppHeight,
} from "@/shell";
import { createBrowserClock, createBrowserConnectivity } from "@/signals";
import { createStorage } from "@/storage";
import { createTeams, TeamsProvider } from "@/teams";

// アプリで1つの部品を、1度だけ生成して結ぶ。生成は副作用を持たない(事前描画でも生成でき、実行環境の大域の名前には、使うときに初めて触る)。
function composeApp() {
  // 土台の実装。
  const storage = createStorage();
  const clock = createBrowserClock();
  const connectivity = createBrowserConnectivity();
  const pageNavigation = createBrowserPageNavigation();
  const authenticator = createAuthenticator(createClient);
  const localIdentity = createLocalIdentity({
    storage,
    changes: authenticator,
  });

  // 記録の利用者(この文書の間、変わらない)。記録の持ち主(段6の`rounds`)が載るまでは、開始のときに端末の識別情報から1度だけ読んだ利用者を返す。
  // 段6で、記録の持ち主の`user`に差し替える。
  let recordUserId: string | null = null;

  const session = createSession({
    authenticator,
    pageNavigation,
    recordUser: () => recordUserId,
    identity: localIdentity,
    clock,
    connectivity,
  });
  // 通信が要る操作の手続き。サインインの読取りはセッションの持ち主(認証)が渡す。
  const content = createContentFetcher({
    sessionReader: authenticator,
    connectivity,
    clock,
  });

  return {
    session,
    account: createAccount({
      authenticator,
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
    teams: createTeams({
      database: createDatabase<"teams">(),
      content,
      pageNavigation,
      connectivity,
    }),
    closedNotices: createClosedNoticeStore(storage),
    // アプリの中のリンクの移動。版の切替(段7)が載るまでは、ページを読み込み直さずに移るだけにする。
    follow: (path: string, replace: boolean) =>
      replace ? pageNavigation.replace(path) : pageNavigation.go(path),
    // 記録の利用者を決めてから、端末の識別情報の追従を始める。追従をやめる関数を返す。
    start: () => {
      recordUserId = localIdentity.read();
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
            <NoticeBanner notices={notices} closedStore={app.closedNotices}>
              <AppLinkProvider follow={app.follow}>{children}</AppLinkProvider>
            </NoticeBanner>
          </TeamsProvider>
        </AccountProvider>
      </SessionProvider>
    </NextIntlClientProvider>
  );
}
