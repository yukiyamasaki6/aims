import { useTranslations } from "next-intl";
import type { MouseEvent, ReactNode } from "react";
import { useUserName } from "@/profile";
import {
  CHANGE_EMAIL_HASH,
  CHANGE_USER_NAME_HASH,
  DELETE_ACCOUNT_HASH,
} from "@/routes";
import type { SettingsView } from "@/shell";
import { ActionRowList, buttonVariants, cn, RowContent } from "@/ui";

// 項目の画面へ移るリンク。経路表のハッシュを`href`に持ち、押下は既定の動作を止めて、onMoveを呼ぶ。
function ItemLink({
  hash,
  onMove,
  className,
  children,
}: {
  hash: string;
  onMove: () => void;
  className: string;
  children: ReactNode;
}) {
  return (
    <a
      href={hash}
      onClick={(event: MouseEvent) => {
        event.preventDefault();
        onMove();
      }}
      className={className}
    >
      {children}
    </a>
  );
}

// 分類「アカウント」の本文。上から「ユーザー名」「メールアドレス」「Google認証」、サインアウトの行、「アカウント削除」を、行間だけを線で区切って並べる。本文に分類の見出しは置かない。
// email: 現在のメールアドレス(読めないときは空)。google: 「Google認証」の行(認証の部品)。
// onMove: 項目の画面へ移る操作。signOut: サインアウトの行(認証の部品)。
export function SettingsAccount({
  email,
  google,
  onMove,
  signOut,
}: {
  email: string;
  google: ReactNode;
  onMove: (view: SettingsView) => void;
  signOut: ReactNode;
}) {
  const t = useTranslations("settings");
  const tProfile = useTranslations("profile");
  // 端末に写しが無い間(読み込み中と取得失敗)は空にする。失敗の表示と再試行は項目の画面が持つ。決めていなければ「未設定」。
  const { userName } = useUserName();
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-xl px-8 pt-4 pb-8">
        <ActionRowList>
          <ItemLink
            hash={CHANGE_USER_NAME_HASH}
            onMove={() => onMove("user-name")}
            className={cn(buttonVariants({ variant: "ghost", size: "row" }))}
          >
            <RowContent
              name={tProfile("userName")}
              value={
                userName === undefined
                  ? ""
                  : (userName ?? tProfile("userNamePlaceholder"))
              }
              action={t("userNameChange")}
            />
          </ItemLink>
          <ItemLink
            hash={CHANGE_EMAIL_HASH}
            onMove={() => onMove("email")}
            className={cn(buttonVariants({ variant: "ghost", size: "row" }))}
          >
            <RowContent
              name={t("emailRow")}
              value={email}
              action={t("emailChange")}
            />
          </ItemLink>
          {google}
          {signOut}
          {/* 行全体がリンクで、左揃えの赤字(背景は持たない)。 */}
          <ItemLink
            hash={DELETE_ACCOUNT_HASH}
            onMove={() => onMove("delete-account")}
            className={cn(
              buttonVariants({ variant: "ghost", size: "row" }),
              "text-destructive hover:text-destructive",
            )}
          >
            {t("deleteAccountRow")}
          </ItemLink>
        </ActionRowList>
      </div>
    </div>
  );
}
