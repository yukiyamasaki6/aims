"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { Profile } from "./profile";

const ProfileContext = createContext<Profile | null>(null);

// 画面へ、本人のユーザー名の読み込みと変更の手続きを渡す。
export function ProfileProvider({
  profile,
  children,
}: {
  profile: Profile;
  children: ReactNode;
}) {
  return (
    <ProfileContext.Provider value={profile}>
      {children}
    </ProfileContext.Provider>
  );
}

export function useProfile(): Profile {
  const profile = useContext(ProfileContext);
  if (!profile) throw new Error("ProfileProvider がありません。");
  return profile;
}
