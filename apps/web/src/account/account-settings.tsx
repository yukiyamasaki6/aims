"use client";

import { useSyncExternalStore } from "react";
import type { AccountSummaryStore } from "@/session";
import type { SettingsView } from "@/shell";
import { useAccount } from "./account-context";
import { ChangeEmailForm } from "./change-email-form";
import { ChangeUserNameForm } from "./change-user-name-form";
import { DeleteAccountForm } from "./delete-account-form";
import type { GoogleReturn } from "./google-return";
import { LinkGoogleRow } from "./link-google-row";
import { SettingsAccount } from "./settings-account";
import { SignOutButton } from "./sign-out-button";

// 設定パネルのうち、アカウントの表示。分類「アカウント」の本文と、その項目の画面(ユーザー名とメールアドレスの変更、アカウント削除)。
export type AccountSettingsView = Exclude<SettingsView, "notices" | "legal">;

// 設定パネルの中身のうち、アカウントの表示を描く。枠(見出し、分類の一覧、閉じる)は入口が組み立てる。
// onMove: パネルの中で移る(枠の経路の`move`)。onBack: 項目の画面から分類「アカウント」へ戻る(枠の経路の`back`)。
// takeGoogleReturn: 入口が読み込み時に読んだGoogleの追加の戻りを取り出す(2回目からはnull)。
export function AccountSettings({
  view,
  onMove,
  onBack,
  takeGoogleReturn,
}: {
  view: AccountSettingsView;
  onMove: (view: SettingsView) => void;
  onBack: () => void;
  takeGoogleReturn: () => GoogleReturn | null;
}) {
  const account = useAccount();
  const summary = useSummary(account.summaries);
  // 設定はサインインの後にしか開けず、記録はサインインの通知が書いている。型のための分岐で、記録が無いときは何も描かない。
  if (summary === null) return null;
  switch (view) {
    case "account":
      return (
        <SettingsAccount
          email={summary.email}
          google={
            <LinkGoogleRow
              linkGoogle={account.linkGoogle}
              google={summary.google}
              takeReturn={takeGoogleReturn}
            />
          }
          signOut={<SignOutButton signOut={account.signOut} />}
          onMove={onMove}
        />
      );
    case "user-name":
      return <ChangeUserNameForm onBack={onBack} />;
    case "email":
      return (
        <ChangeEmailForm
          changeEmail={account.changeEmail}
          currentEmail={summary.email}
          siteKey={account.siteKey}
          onBack={onBack}
        />
      );
    case "delete-account":
      return (
        <DeleteAccountForm
          deleteAccount={account.deleteAccount}
          siteKey={account.siteKey}
          onBack={onBack}
        />
      );
  }
}

// 端末のアカウントの概要の記録。変更を購読する。
// 中身は設定パネルが開いた後(水和の後)にだけ描かれるため、サーバーの値は要らない。
function useSummary(summaries: AccountSummaryStore) {
  return useSyncExternalStore(summaries.subscribe, summaries.read);
}
