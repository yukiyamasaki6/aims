"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { notices } from "@/content/notice/notices";
import type { AccountSummaryStore } from "@/features/auth/application/account-summary-store";
import {
  type GoogleReturn,
  linkGoogleReturnOf,
  withoutGoogleReturn,
} from "@/features/auth/domain/google-return";
import { useAccountProcedures } from "@/features/auth/ui/account-procedures-context";
import { ChangeEmailForm } from "@/features/auth/ui/change-email-form";
import { DeleteAccountForm } from "@/features/auth/ui/delete-account-form";
import { LinkGoogleRow } from "@/features/auth/ui/link-google-row";
import { useSession } from "@/features/auth/ui/session-context";
import { SignOutButton } from "@/features/auth/ui/sign-out-button";
import { NoticeList } from "@/features/notice/ui/notice-list";
import type { SettingsView } from "@/features/settings/domain/settings-location";
import { SettingsAccount } from "@/features/settings/ui/settings-account";
import { SettingsPanel } from "@/features/settings/ui/settings-panel";
import type { SettingsRoute } from "@/features/settings/ui/use-settings-route";
import { createBrowserPageNavigation } from "@/lib/page-navigation/infrastructure/browser-page-navigation";

const siteKey = () => process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

// 設定パネルの入口。表示の中身(分類の本文と項目の画面。認証とお知らせの部品)を組み立てて、設定パネルへ渡す。
export function SettingsPanelEntry({ route }: { route: SettingsRoute }) {
  const takeReturn = useGoogleReturn(route.open);
  return (
    <SettingsPanel
      view={route.view}
      busy={route.busy}
      onMove={route.move}
      onClose={route.close}
    >
      {route.view && (
        <SettingsContent
          view={route.view}
          route={route}
          takeReturn={takeReturn}
        />
      )}
    </SettingsPanel>
  );
}

// 読み込み後に1回、Googleアカウントの追加の戻りを読む。戻りなら、戻りを外したURLに書き換えてから、設定パネルを分類「アカウント」で開く(書き換える前に開くと、積んだ項目のURLに戻りが残る)。
// 読んだ戻りは、Googleの行が開いたときに1回だけ取り出す(返す関数)。
function useGoogleReturn(open: () => void): () => GoogleReturn | null {
  const googleReturn = useRef<GoogleReturn | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 読み込み後に1回だけ読む(戻りは外すため、2回目は何もしない)。
  useEffect(() => {
    const { pathname, search } = window.location;
    googleReturn.current = linkGoogleReturnOf(search);
    if (googleReturn.current === null) return;
    createBrowserPageNavigation().replace(
      pathname + withoutGoogleReturn(search),
    );
    open();
  }, []);
  return () => {
    const taken = googleReturn.current;
    googleReturn.current = null;
    return taken;
  };
}

// 表示ごとの中身。
function SettingsContent({
  view,
  route,
  takeReturn,
}: {
  view: SettingsView;
  route: SettingsRoute;
  takeReturn: () => GoogleReturn | null;
}) {
  const procedures = useAccountProcedures();
  const session = useSession();
  const email = useCurrentEmail(procedures.summaries);
  const controls = { onBack: route.back, onBusyChange: route.onBusyChange };
  switch (view) {
    case "account":
      return (
        <SettingsAccount
          email={email}
          google={
            <LinkGoogleRow
              linkGoogle={procedures.linkGoogle}
              takeReturn={takeReturn}
              onBusyChange={route.onBusyChange}
            />
          }
          signOut={<SignOutButton signOut={session.signOut} />}
          onMove={route.move}
        />
      );
    case "notices":
      return <NoticeList notices={notices} />;
    case "email":
      return (
        <ChangeEmailForm
          changeEmail={procedures.changeEmail}
          currentEmail={email}
          siteKey={siteKey()}
          {...controls}
        />
      );
    case "delete-account":
      return (
        <DeleteAccountForm
          deleteAccount={procedures.deleteAccount}
          siteKey={siteKey()}
          {...controls}
        />
      );
  }
}

// 現在のメールアドレス。端末のアカウントの概要の記録から読み、変更を購読する。記録が無いときは空。
// 中身は開いた後(水和の後)にだけ描くため、サーバーの値は要らない。
function useCurrentEmail(summaries: AccountSummaryStore): string {
  return useSyncExternalStore(
    summaries.subscribe,
    () => summaries.read()?.email ?? "",
  );
}
