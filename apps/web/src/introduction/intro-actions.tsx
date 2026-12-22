import Link from "next/link";
import { useTranslations } from "next-intl";
import { SIGN_IN_PATH } from "@/routes";
import { buttonVariants, cn } from "@/ui";
import { InstallButton } from "./install-button";

// 2つのボタンの形と大きさ。角は完全な半円にする。押せる高さは44px(h-11)以上で、紹介画面のほかの操作より大きい。
const ACTION_CLASS = "h-11 rounded-full px-6 text-base";

// 「インストール」と「記録を始める」の1組。
// 「記録を始める」を後(横では右、縦では下)に置き、主要な色で塗りつぶす。「インストール」は枠線だけで描く。
// 狭い画面では縦に並べ、2つとも列の幅いっぱい(上限あり)に広げる。広い画面では横に並べ、2つとも長い方の文言が収まる同じ幅にそろえる。
// 「記録を始める」はサインインの画面(経路表のSIGN_IN_PATH)へのリンクで、リンクなので、水和の前でも動く。
export function IntroActions() {
  const t = useTranslations("introduction");
  return (
    <div className="grid w-full max-w-xs gap-3 sm:w-auto sm:max-w-none sm:auto-cols-fr sm:grid-flow-col">
      <InstallButton className={ACTION_CLASS} />
      <Link href={SIGN_IN_PATH} className={cn(buttonVariants(), ACTION_CLASS)}>
        {t("startButton")}
      </Link>
    </div>
  );
}
