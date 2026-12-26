"use client";

import { useTranslations } from "next-intl";
import { useEffect, useSyncExternalStore } from "react";
import { useProfile } from "./profile-context";

const UNCONFIRMED = () => undefined;

// 端末に控えた自分のユーザー名。決めていなければnull、控えが無ければundefined。読み込みは始めない。
export function useSavedUserName(): string | null | undefined {
  const { userName } = useProfile();
  return useSyncExternalStore(userName.subscribe, userName.read, UNCONFIRMED);
}

// 端末に控えた自分のユーザー名を即座に使い、開いた後に裏で控えを最新にする。最新にできなくても示さない。
export function useUserName(): string | null | undefined {
  const profile = useProfile();
  useEffect(() => void profile.refresh(), [profile]);
  return useSavedUserName();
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
