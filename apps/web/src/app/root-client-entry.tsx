"use client";

import { usePathname } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { type ReactNode, useEffect, useLayoutEffect, useState } from "react";
import { AccountProvider, createAccount } from "@/account";
import { createContentFetcher } from "@/action";
import { audienceOf, redirectOf } from "@/auth-routes";
import { ContactProvider, createBrowserContact } from "@/contact";
import { createHistory, HistoryProvider } from "@/history";
import { intlConfig } from "@/i18n";
import { createBrowserInvitation, InvitationProvider } from "@/invitation";
import { createClosedNoticeStore, NoticeBanner, notices } from "@/notice";
import { createProfile, ProfileProvider, type UserNameStore } from "@/profile";
import { createRounds, RoundsProvider } from "@/rounds";
import {
  framePathOf,
  ROUND_FRAME_PATH,
  ROUNDS_JOIN_PATH,
  SW_PATH,
  TEAM_FRAME_PATH,
  TEAMS_JOIN_PATH,
} from "@/routes";
import { createClient, createDatabase } from "@/server";
import {
  createAuthenticator,
  createLocalIdentity,
  createSession,
  SessionProvider,
  SIGNED_IN_ATTRIBUTE,
} from "@/session";
import {
  AppLinkProvider,
  createBrowserPageNavigation,
  createBrowserServiceWorker,
  createUpdateActivation,
  MoveLine,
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
import { AUDIENCE_ATTRIBUTE } from "./audience-gate";

// 水和の完了の印。E2Eが、ハードナビゲーションの直後に操作する前に待つ(tests/e2e/helpers/auth.tsのwaitForHydration)。画面の内容が描かれたことは表さない。
export const HYDRATED_ATTRIBUTE = "data-app-hydrated";

// 本文を描く前に準備を待つ画面の枠。静的な枠に、待っている形の線を入れる。
const PREPARED_FRAMES: (string | null)[] = [
  TEAM_FRAME_PATH,
  TEAMS_JOIN_PATH,
  ROUND_FRAME_PATH,
  ROUNDS_JOIN_PATH,
];

// アプリで1つの部品を、1度だけ生成して結ぶ。生成は副作用を持たない(事前描画でも生成でき、実行環境の大域の名前には、使うときに初めて触る)。
function composeApp() {
  const storage = createStorage();
  const clock = createBrowserClock();
  const connectivity = createBrowserConnectivity();
  const visibility = createBrowserVisibility();
  // 画面の準備は、それぞれの能力が持つ。移動の持ち主は、移るときに初めて準備を呼ぶので、能力より先に作る。
  const pageNavigation = createBrowserPageNavigation((path) => {
    const url = new URL(path, window.location.href);
    return teams.prepare(url) ?? rounds.prepare(url);
  });
  const authenticator = createAuthenticator(createClient);
  const localIdentity = createLocalIdentity({
    storage,
    changes: authenticator,
  });
  // 通信が要る操作の手続き。サインインの読取りはセッションの持ち主(認証)が渡す。
  const content = createContentFetcher({
    sessionReader: authenticator,
    connectivity,
    clock,
  });
  // ユーザー名の端末の写しは、アカウントの概要の記録に持つ。
  const { summaries } = localIdentity;
  const userNames: UserNameStore = {
    read: () => summaries.read()?.userName,
    write: (userId, userName) => {
      const summary = summaries.read();
      if (summary?.userId === userId) summaries.write({ ...summary, userName });
    },
    subscribe: summaries.subscribe,
  };
  const profile = createProfile({
    database: createDatabase<"profile">(),
    content,
    connectivity,
    store: userNames,
    // チームの一覧は、メンバーとして自分の名前も持つ。
    onChanged: () => teams.list.refresh(),
  });
  const teams = createTeams({
    database: createDatabase<"teams">(),
    content,
    connectivity,
    visibility,
    storage,
    // 読めるラウンドが変わり得るので、点数一覧と最近の活動に読み直させる。
    onChanged: () => rounds.notifyAccepted(),
  });
  // 退会のときの端末の記録の消去は、生成のときに保存の登録表へ登録する。
  const rounds = createRounds({
    storage,
    identity: localIdentity,
    content,
    database: createDatabase<"rounds">(),
    sessionReader: authenticator,
    connectivity,
    visibility,
    clock,
    ids: createBrowserUniqueIds(),
    pageNavigation,
  });
  const history = createHistory({
    storage,
    identity: localIdentity,
    content,
    database: createDatabase<"history">(),
    pageNavigation,
    connectivity,
    clock,
    rounds,
  });
  // 新しい版への切替。ページを読み込む前に、記録の保存の完了を待つ。保存の形式を上げる版が別のタブで開いたら、新しい版で読み込み直す。
  const activation = createUpdateActivation({
    host: createBrowserServiceWorker(SW_PATH),
    settled: rounds.settled,
    navigation: pageNavigation,
  });
  rounds.onOutdated(activation.reloadToLatest);
  // セッションの「記録の利用者か」の確認は、記録の持ち主の利用者で行う。
  const session = createSession({
    authenticator,
    pageNavigation,
    recordUser: rounds.user,
    identity: localIdentity,
    clock,
    connectivity,
  });

  return {
    session,
    account: createAccount({
      authenticator,
      summaries,
      session,
      // 退会の成功を知ったときの端末の記録の消去。
      eraseUser: storage.eraseUser,
      database: createDatabase<"account">(),
      pageNavigation,
      clock,
      connectivity,
      siteKey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "",
    }),
    profile,
    invitation: createBrowserInvitation(),
    pageNavigation,
    contact: createBrowserContact(localIdentity.read),
    teams,
    rounds,
    history,
    closedNotices: createClosedNoticeStore(storage),
    // アプリの中のリンクの移動。新しい版へ替わっていれば、保存を待ってからページ全体を読み込む。
    follow: activation.follow,
    // 描く前の判定(audience-gate.ts)のうち、描いた後・描画の前に行うもの。<html>の印を端末の識別情報に合わせ、開いた画面(パス)を見せてはいけなければ、ページ全体を置き換えて移る。
    // アプリの画面でなくなったら、移動の持ち主が覚えた画面を捨てる。ロゴのリンクやブラウザの戻る・進むは、持ち主を通らずに外へ出るためである。
    admit: (pathname: string) => {
      const signedIn = localIdentity.read() !== null;
      document.documentElement.toggleAttribute(SIGNED_IN_ATTRIBUTE, signedIn);
      const { search, hash } = window.location;
      const destination = redirectOf({ pathname, search, hash }, signedIn);
      if (destination !== null) pageNavigation.loadReplacing(destination);
      if (audienceOf(pathname) !== "signed-in") pageNavigation.leave();
    },
    // 記録の利用者(この文書の間、変わらない)を端末の識別情報から決め、サインイン済みなら記録とチームの一覧を始めてから、識別情報の追従と、版の切替の見張りと、画面の移動を始める。追従と移動をやめる関数を返す。
    // サインアウト状態の文書はどちらも始めない(使う画面は見せない)。サインインは文書を読み込み直し(`session`)、読み込み直した文書が記録を始める。
    start: () => {
      const user = localIdentity.read();
      let stopTeams = () => {};
      if (user !== null) {
        rounds.start(user);
        stopTeams = teams.start();
      }
      activation.start();
      const stopNavigation = pageNavigation.start();
      const stopIdentity = localIdentity.start();
      // サインインの通知で、端末にユーザー名の写しが無ければ読んでおく。
      // オンライン復帰の待ちは1つだけ持ち、止めるときに解く。
      let stopWaiting = () => {};
      const stopWarming = authenticator.subscribe((change) => {
        if (change.kind !== "signed-in" || userNames.read() !== undefined)
          return;
        stopWaiting();
        stopWaiting = profile.whenOnline(() => void profile.refresh());
      });
      return () => {
        stopWaiting();
        stopWarming();
        stopIdentity();
        stopNavigation();
        stopTeams();
      };
    },
  };
}

// ルートレイアウトはサーバー専用のexport(メタデータ)を持ち、クライアントの処理を持てないため、この入口が起動地点の代わりに、アプリで1度だけ動く部品を生成して始め、アプリの全体を包む。
// 端末の識別情報の記録は、サインイン(新規登録を含む)を含む全ページで有効にする。
export function RootClientEntry({ children }: { children: ReactNode }) {
  const [app] = useState(composeApp);
  const pathname = usePathname();
  // アプリ全体の領域の高さ(根の枠が決める)を、スタンドアロンでは実測の可視の高さに合わせる。
  useAppHeight();
  // 開いた画面ごとに、描画の前に判定する。画面ごとには判定しない。
  useLayoutEffect(() => app.admit(pathname), [app, pathname]);
  useEffect(() => app.start(), [app]);
  useEffect(() => {
    document.documentElement.setAttribute(HYDRATED_ATTRIBUTE, "");
  }, []);

  return (
    <NextIntlClientProvider {...intlConfig}>
      <SessionProvider session={app.session}>
        <AccountProvider account={app.account}>
          <ProfileProvider profile={app.profile}>
            <InvitationProvider
              invitation={app.invitation}
              navigation={app.pageNavigation}
            >
              <TeamsProvider teams={app.teams} navigation={app.pageNavigation}>
                <RoundsProvider rounds={app.rounds}>
                  <HistoryProvider history={app.history}>
                    {/* 画面の全体を包み、見せてよい利用者を書く。描く前の判定のスタイルが、見せてはいけないときに隠す。 */}
                    <div
                      className="contents"
                      {...{ [AUDIENCE_ATTRIBUTE]: audienceOf(pathname) }}
                    >
                      <MoveLine
                        navigation={app.pageNavigation}
                        prepares={PREPARED_FRAMES.includes(
                          framePathOf(pathname),
                        )}
                      />
                      <NoticeBanner
                        notices={notices}
                        closedStore={app.closedNotices}
                      >
                        <AppLinkProvider
                          follow={app.follow}
                          begin={app.pageNavigation.begin}
                        >
                          <ContactProvider contact={app.contact}>
                            {children}
                          </ContactProvider>
                        </AppLinkProvider>
                      </NoticeBanner>
                    </div>
                  </HistoryProvider>
                </RoundsProvider>
              </TeamsProvider>
            </InvitationProvider>
          </ProfileProvider>
        </AccountProvider>
      </SessionProvider>
    </NextIntlClientProvider>
  );
}
