"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useUserName, useUserNameInput } from "@/profile";
import { BackButton, ScreenFrame } from "@/shell";
import { NameForm, useHydrated } from "@/ui";

// ユーザー名変更の画面。見出しと戻る操作の下に、名前を決める画面と同じ入力欄と保存の部品を置く。保存に成功したら分類「アカウント」へ戻り、成功の表示は出さない。
// 欄は待たずに出し、端末に控えた名前を入れる。裏の読み込みで控えが変わっても、開いている欄は変えず、次に開いたときに反映する。
// 保存の応答待ち中に画面が外れたときは、後から届いた成功でも戻らない(保存そのものは止めない)。
// onBack: 設定パネルの分類「アカウント」へ戻る。
export function ChangeUserNameForm({ onBack }: { onBack: () => void }) {
  const t = useTranslations("profile");
  const tAuth = useTranslations("auth");
  const userName = useUserName();
  const hydrated = useHydrated();
  // Strict Modeの再実行でも、表示されている間だけ真になる。
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  return (
    <ScreenFrame
      title={t("userName")}
      leading={<BackButton label={tAuth("back")} onBack={onBack} />}
    >
      <div className="h-full overflow-y-auto">
        <main className="mx-auto flex min-h-full max-w-sm flex-col items-center justify-center gap-4 p-8">
          <div className="w-full">
            {/* 控えは水和の後に読めるので、水和の前の空の欄を引き継がないように作り直す。 */}
            <UserNameForm
              key={String(hydrated)}
              userName={userName}
              onDone={() => {
                if (shown.current) onBack();
              }}
            />
          </div>
        </main>
      </div>
    </ScreenFrame>
  );
}

// 開いたときの名前で作り、後から替わっても変えない。
// 端末に控えた名前が無ければ、空の欄に「未設定」を薄い文字で示す。
function UserNameForm({
  userName,
  onDone,
}: {
  userName: string | null | undefined;
  onDone: () => void;
}) {
  const t = useTranslations("profile");
  const [opened] = useState(userName);
  const { validate, save } = useUserNameInput();
  return (
    <NameForm
      label={t("userName")}
      value={opened ?? ""}
      placeholder={opened ? undefined : t("userNamePlaceholder")}
      validate={validate}
      onSave={save}
      onDone={onDone}
    />
  );
}
