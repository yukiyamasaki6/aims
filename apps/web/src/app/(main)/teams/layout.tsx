import type { ReactNode } from "react";
import { UserNameGate } from "@/features/teams/ui/user-name-gate";

// `/teams`配下の全ての画面は、ユーザー名を決めている利用者にだけ内容を出す。
export default function TeamsLayout({ children }: { children: ReactNode }) {
  return <UserNameGate>{children}</UserNameGate>;
}
