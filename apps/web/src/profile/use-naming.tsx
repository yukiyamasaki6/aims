"use client";

import { useTranslations } from "next-intl";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { NameEditDialog } from "@/ui";
import { useProfile } from "./profile-context";
import { useUserNameInput } from "./use-user-name";

type NamingResult =
  | { status: "ok" }
  | { status: "cancelled" }
  | { status: "offline" | "error" };

export type Naming = {
  // 名前が要る操作の直前に呼び、`ok`のときだけ操作を続ける。名前が無ければ`dialog`で決めさせる。元の操作はせず、例外も投げない。
  // 呼び出し側は、呼ぶ前から操作の結果が出るまで処理中にし、重ねて呼ばない。
  ensure: () => Promise<NamingResult>;
  // 名前を決めるダイアログ。閉じている間は何も描かない。手順の途中で消えない位置に描き、ダイアログの中から使うときはその中に描く。
  dialog: ReactNode;
};

export function useNaming({
  description,
  submitLabel,
}: {
  // 名前を決める理由(どの操作に要るか)。
  description: string;
  // 決めると操作が続くことが分かる、ボタンの文言。
  submitLabel: string;
}): Naming {
  const t = useTranslations("profile");
  const profile = useProfile();
  const { validate, save } = useUserNameInput();
  const [open, setOpen] = useState(false);
  // 開いているダイアログの結果を決める関数。
  const pending = useRef<((result: NamingResult) => void) | null>(null);
  const shown = useRef(true);

  // 最初に決まった結果だけを採り、ダイアログを閉じる。
  const decide = useCallback((result: NamingResult) => {
    pending.current?.(result);
    pending.current = null;
    setOpen(false);
  }, []);

  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      decide({ status: "cancelled" });
    };
  }, [decide]);

  const ensure = useCallback(async (): Promise<NamingResult> => {
    // 端末の写しの「未設定」は、別の端末で決めた後のことがあるので、読み直す。
    if (typeof profile.userName.read() !== "string") {
      const result = await profile.refresh();
      if (result.status !== "ok") return { status: result.status };
      if (result.data === null) {
        // 画面を離れた後は、ダイアログを開かない。
        if (!shown.current) return { status: "cancelled" };
        return new Promise((resolve) => {
          pending.current = resolve;
          setOpen(true);
        });
      }
    }
    return { status: "ok" };
  }, [profile]);

  const dialog = open && (
    <NameEditDialog
      open
      onOpenChange={(next) => {
        if (!next) decide({ status: "cancelled" });
      }}
      title={t("setupTitle")}
      description={description}
      label={t("userName")}
      value=""
      submitLabel={submitLabel}
      validate={validate}
      onSave={async (name) => {
        const failure = await save(name);
        if (failure === null) decide({ status: "ok" });
        return failure;
      }}
    />
  );

  return { ensure, dialog };
}
