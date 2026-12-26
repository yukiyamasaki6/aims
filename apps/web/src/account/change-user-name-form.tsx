"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { useUserName, useUserNameInput } from "@/profile";
import { ScreenFrame } from "@/shell";
import { FetchState, NameForm } from "@/ui";
import { BackButton } from "./back-button";

// ユーザー名変更の画面。見出しと戻る操作の下に、名前を決める画面と同じ入力欄と保存の部品を置く。保存に成功したら分類「アカウント」へ戻り、成功の表示は出さない。
// 欄は開いたときの名前で作り、裏の読み込みで名前が変わっても入力は変えない。写しが無い間は欄を出さず、読めなければ失敗と再試行を出す。
// 保存の応答待ち中に画面が外れたときは、後から届いた成功でも戻らない(保存そのものは止めない)。
// onBack: 設定パネルの分類「アカウント」へ戻る。
export function ChangeUserNameForm({ onBack }: { onBack: () => void }) {
  const t = useTranslations("profile");
  const { userName, failure, retry } = useUserName();
  const { validate, save } = useUserNameInput();
  // Strict Modeの再実行でも、表示されている間だけ真になる。
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  return (
    <ScreenFrame title={t("userName")} leading={<BackButton onBack={onBack} />}>
      <div className="h-full overflow-y-auto">
        <main className="mx-auto flex min-h-full max-w-sm flex-col items-center justify-center gap-4 p-8">
          {userName !== undefined ? (
            <div className="w-full">
              <NameForm
                label={t("userName")}
                value={userName ?? ""}
                placeholder={t("userNamePlaceholder")}
                validate={validate}
                onSave={save}
                onDone={() => {
                  if (shown.current) onBack();
                }}
              />
            </div>
          ) : (
            failure && (
              <FetchState
                view={{ status: failure }}
                retrying={false}
                onRetry={retry}
              />
            )
          )}
        </main>
      </div>
    </ScreenFrame>
  );
}
