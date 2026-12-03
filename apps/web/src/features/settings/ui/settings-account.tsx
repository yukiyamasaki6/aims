import { useTranslations } from "next-intl";
import type { MouseEvent, ReactNode } from "react";
import { Row, RowList } from "@/components/row-list";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  type SettingsItemView,
  settingsHashOf,
} from "../domain/settings-location";

// 項目の画面へ移る、行の右端のリンク。経路表のハッシュを`href`に持ち、押下は既定の動作を止めて、受け取った移る操作を呼ぶ。
function RowLink({
  view,
  onMove,
  children,
}: {
  view: SettingsItemView;
  onMove: (view: SettingsItemView) => void;
  children: ReactNode;
}) {
  return (
    <span className="flex h-11 items-center">
      <a
        href={settingsHashOf(view)}
        onClick={(event: MouseEvent) => {
          event.preventDefault();
          onMove(view);
        }}
        className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
      >
        {children}
      </a>
    </span>
  );
}

// アカウント削除の行。行全体が、アカウント削除の画面へ移るリンクで、左揃えの赤字(背景は持たない)。経路表のハッシュを`href`に持ち、押下は既定の動作を止めて、受け取った移る操作を呼ぶ。
function DeleteAccountRow({
  onMove,
}: {
  onMove: (view: SettingsItemView) => void;
}) {
  const t = useTranslations("settings");
  return (
    <a
      href={settingsHashOf("delete-account")}
      onClick={(event: MouseEvent) => {
        event.preventDefault();
        onMove("delete-account");
      }}
      className={cn(
        buttonVariants({ variant: "ghost", size: "row" }),
        "text-destructive hover:text-destructive",
      )}
    >
      {t("deleteAccountRow")}
    </a>
  );
}

// 分類「アカウント」の本文。上から「メールアドレス」「Google認証」、入口が渡すサインアウトの行、「アカウント削除」を、行間だけを線で区切って並べる。本文に分類の見出しは置かない。
// email: 現在のメールアドレス(読めないときは空)。renderGoogle: 「Google認証」の値と操作(認証の部品)。onBusyChange: その処理中の知らせ。
// onMove: 項目の画面へ移る操作。signOut: サインアウトの行(認証の部品)。
export function SettingsAccount({
  email,
  renderGoogle,
  onBusyChange,
  onMove,
  signOut,
}: {
  email: string;
  renderGoogle: (controls: {
    onBusyChange: (busy: boolean) => void;
  }) => ReactNode;
  onBusyChange: (busy: boolean) => void;
  onMove: (view: SettingsItemView) => void;
  signOut: ReactNode;
}) {
  const t = useTranslations("settings");
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-xl px-8 pt-4 pb-8">
        <RowList>
          <Row name={t("emailRow")}>
            <span className="flex h-11 min-w-0 flex-1 items-center">
              <span className="truncate text-muted-foreground">{email}</span>
            </span>
            <RowLink view="email" onMove={onMove}>
              {t("emailChange")}
            </RowLink>
          </Row>
          <Row name={t("googleRow")}>{renderGoogle({ onBusyChange })}</Row>
          {signOut}
          <DeleteAccountRow onMove={onMove} />
        </RowList>
      </div>
    </div>
  );
}
