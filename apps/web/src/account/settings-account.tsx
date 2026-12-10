import { useTranslations } from "next-intl";
import type { MouseEvent, ReactNode } from "react";
import { CHANGE_EMAIL_HASH, DELETE_ACCOUNT_HASH } from "@/routes";
import type { SettingsView } from "@/shell";
import { buttonVariants, cn, Row, RowList } from "@/ui";

// 項目の画面と、そのハッシュ(経路表の値)。
type SettingsItemView = "email" | "delete-account";
const HASH_OF_ITEM: Record<SettingsItemView, string> = {
  email: CHANGE_EMAIL_HASH,
  "delete-account": DELETE_ACCOUNT_HASH,
};

// 項目の画面へ移る、行の右端のリンク。経路表のハッシュを`href`に持ち、押下は既定の動作を止めて、受け取った移る操作を呼ぶ。
function RowLink({
  view,
  onMove,
  children,
}: {
  view: SettingsItemView;
  onMove: (view: SettingsView) => void;
  children: ReactNode;
}) {
  return (
    <span className="flex h-11 items-center">
      <a
        href={HASH_OF_ITEM[view]}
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
  onMove: (view: SettingsView) => void;
}) {
  const t = useTranslations("settings");
  return (
    <a
      href={HASH_OF_ITEM["delete-account"]}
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

// 分類「アカウント」の本文。上から「メールアドレス」「Google認証」、サインアウトの行、「アカウント削除」を、行間だけを線で区切って並べる。本文に分類の見出しは置かない。
// email: 現在のメールアドレス(読めないときは空)。google: 「Google認証」の値と操作(認証の部品)。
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
          <Row name={t("googleRow")}>{google}</Row>
          {signOut}
          <DeleteAccountRow onMove={onMove} />
        </RowList>
      </div>
    </div>
  );
}
