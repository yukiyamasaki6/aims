"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useProfile } from "./profile-context";

const UNCONFIRMED = () => undefined;

// 自分のユーザー名。端末の写しを即座に使い、開いた後に裏で最新にする。決めていなければ`userName`はnull、端末に写しが無くまだ読めていなければundefined(読めなければ`failure`)。
export function useUserName() {
  const profile = useProfile();
  const userName = useSyncExternalStore(
    profile.userName.subscribe,
    profile.userName.read,
    UNCONFIRMED,
  );
  const [failure, setFailure] = useState<"offline" | "error" | null>(null);
  // 読み込みは、開いたときと再試行のときだけ行う。
  const load = useCallback(() => {
    void profile.refresh().then((result) => {
      setFailure(result.status === "ok" ? null : result.status);
    });
  }, [profile]);
  useEffect(load, [load]);
  const retry = useCallback(() => {
    setFailure(null);
    load();
  }, [load]);
  // 操作の時点の名前。端末の写しがあればその値を、無ければ読み込みの結果を返す。
  const confirm = useCallback(async () => {
    const copy = profile.userName.read();
    return copy === undefined
      ? profile.refresh()
      : ({ status: "ok", data: copy } as const);
  }, [profile]);
  // 写しが無いまま読めなかったときだけ、通信の復帰で読み直す。
  const offline = failure === "offline";
  useEffect(() => {
    if (!offline) return;
    return profile.whenOnline(retry);
  }, [offline, profile, retry]);
  return {
    userName,
    failure: userName === undefined ? failure : null,
    retry,
    confirm,
  };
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
