"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useFetchResult } from "@/ui";
import { useProfile } from "./profile-context";

// 自分のユーザー名の読み込み。決めていなければ`userName`はnullで、どこで保存しても保存した名前になる。
export function useUserName() {
  const profile = useProfile();
  const { view, retry } = useFetchResult(
    profile.loadUserName,
    profile.whenOnline,
  );
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => profile.onUserNameChanged(setSaved), [profile]);
  const loaded = view.status === "ok" ? view.data : null;
  return { view, retry, userName: saved ?? loaded };
}

// ユーザー名の入力の確かめと保存。空白だけの名前は送らない。
export function useUserNameInput() {
  const t = useTranslations("profile");
  const profile = useProfile();
  return {
    validate: (name: string) => (name.trim() === "" ? t("required") : null),
    save: async (name: string) => {
      const result = await profile.changeUserName(name);
      if (result.status === "ok") return null;
      return t(result.status === "offline" ? "offline" : "failed");
    },
  };
}
