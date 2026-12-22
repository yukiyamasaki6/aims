import { useTranslations } from "next-intl";
import { Button, Dialog, DialogContent, DialogTitle } from "@/ui";

const PLATFORMS = ["Iphone", "Android", "Pc"] as const;

// アプリとして入れる手順のダイアログ。端末やブラウザを判定せず、全ての手順を並べる。
export function InstallStepsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("introduction");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex flex-col gap-4">
        <DialogTitle>{t("installStepsDialogTitle")}</DialogTitle>
        <dl className="flex flex-col gap-3 text-sm">
          {PLATFORMS.map((platform) => (
            <div key={platform} className="flex flex-col gap-1">
              <dt className="font-medium">
                {t(`installStepsDialog${platform}`)}
              </dt>
              <dd className="text-muted-foreground">
                {t(`installStepsDialog${platform}Steps`)}
              </dd>
            </div>
          ))}
        </dl>
        <Button
          variant="outline"
          className="h-11 w-full"
          onClick={() => onOpenChange(false)}
        >
          {t("installStepsDialogClose")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
