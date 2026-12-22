import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button, cn } from "@/ui";
import { createBrowserInstallPrompt } from "./browser-install-prompt";
import { InstallStepsDialog } from "./install-steps-dialog";

const installPrompt = createBrowserInstallPrompt();

// 「インストール」。保管された確認のイベントがあればブラウザの確認を出し、出せなければ手順のダイアログを開く。
// インストールしたアプリで開いているとき(display-mode: standalone)は、CSSで水和の前から隠す。
export function InstallButton({ className }: { className: string }) {
  const t = useTranslations("introduction");
  const [stepsOpen, setStepsOpen] = useState(false);
  async function install() {
    if (!(await installPrompt.prompt())) setStepsOpen(true);
  }
  return (
    <>
      <Button
        variant="outline"
        className={cn(className, "[@media(display-mode:standalone)]:hidden")}
        onClick={install}
      >
        {t("installButton")}
      </Button>
      <InstallStepsDialog open={stepsOpen} onOpenChange={setStepsOpen} />
    </>
  );
}
