"use client";

import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import { InlineTextEditor } from "@/components/inline-text-editor";
import { ScreenFrame } from "@/components/screen-frame";
import { SectionHeading } from "@/components/section-heading";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMountedRef } from "@/hooks/use-mounted-ref";
import { NEW_TEAM_PATH } from "@/routes";
import type { TeamFailure, TeamResult } from "../domain/team";
import { TeamBody, TeamCenteredBody, TeamLoadState } from "./team-load-state";
import { TeamRouteSkeleton } from "./team-skeletons";
import { useTeamCommands } from "./teams-context";
import { useFailureText, useTeamData } from "./use-team-screen";

type UserNameValue = {
  // 保存済みのユーザー名。`UserNameGate`の子には、決めた後だけ渡る。
  userName: string | null;
  // 保存し、成功したときだけ保存済みのユーザー名を変える。
  changeUserName: (name: string) => Promise<TeamResult>;
};

const UserNameContext = createContext<UserNameValue | null>(null);

function useUserName(): UserNameValue {
  const value = useContext(UserNameContext);
  if (!value) throw new Error("UserNameGate がありません。");
  return value;
}

// 決めていないユーザー名の設定。メッセージ、入力欄、「交流を開始」だけを出し、送る間はボタンだけを押せなくする。空のときは送らない。
function UserNameSetupForm() {
  const t = useTranslations("teams");
  const { changeUserName } = useUserName();
  const failureText = useFailureText();
  const mounted = useMountedRef();
  const inputId = useId();
  const [name, setName] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function submit() {
    if (name === "" || sending) return;
    setFailure(null);
    setSending(true);
    const result = await changeUserName(name);
    if (!mounted.current || result.status === "ok") return;
    setFailure(failureText("rename", result.status));
    setSending(false);
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <p className="text-sm">{t("userNameSetup")}</p>
      <div className="flex flex-col gap-1">
        <label htmlFor={inputId} className="text-muted-foreground text-xs">
          {t("userName")}
        </label>
        <Input
          id={inputId}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <Button type="submit" disabled={sending}>
        {t("userNameStart")}
      </Button>
      {failure && (
        <p role="alert" className="text-center text-destructive text-sm">
          {failure}
        </p>
      )}
    </form>
  );
}

// 名前が確定していない間の画面。読み込み中は経路のスケルトン、決めていなければ設定、読み込みの失敗は再試行。
function PendingScreen({
  loaded,
  failure,
  pathname,
  onRetry,
}: {
  loaded: boolean;
  failure: TeamFailure | null;
  pathname: string;
  onRetry: () => void;
}) {
  const t = useTranslations("teams");
  if (!loaded) return <TeamRouteSkeleton pathname={pathname} />;
  return (
    <ScreenFrame title={t("title")}>
      {failure === null ? (
        <TeamCenteredBody>
          <UserNameSetupForm />
        </TeamCenteredBody>
      ) : (
        <TeamBody>
          <TeamLoadState status={failure} loading={null} onRetry={onRetry} />
        </TeamBody>
      )}
    </ScreenFrame>
  );
}

// `/teams`配下の全ての画面の入口。ユーザー名を読み、決めている利用者にだけ子を出す。読み込みの間は開こうとした経路の画面のスケルトンを、決めていないときはヘッダー「チーム」と上下中央の設定を出し、`/teams/new`へ置き換えで移す。
export function UserNameGate({ children }: { children: ReactNode }) {
  const commands = useTeamCommands();
  const mounted = useMountedRef();
  const pathname = usePathname();
  const router = useRouter();
  const { result, retry } = useTeamData(commands.loadUserName);
  // 保存に成功した名前。読み込んだ名前より新しい。
  const [saved, setSaved] = useState<string | null>(null);
  const loaded = result?.status === "ok" ? result.data : null;
  const userName = saved ?? loaded;

  const value = useMemo<UserNameValue>(
    () => ({
      userName,
      changeUserName: async (name) => {
        const changed = await commands.changeUserName(name);
        if (changed.status === "ok" && mounted.current) setSaved(name);
        return changed;
      },
    }),
    [commands, mounted, userName],
  );

  const named = result?.status === "ok" && userName !== null;
  const unnamed = result?.status === "ok" && userName === null;
  const needsMove = unnamed && pathname !== NEW_TEAM_PATH;
  useEffect(() => {
    if (needsMove) router.replace(NEW_TEAM_PATH);
  }, [needsMove, router]);

  return (
    <UserNameContext.Provider value={value}>
      {named ? (
        children
      ) : (
        <PendingScreen
          failure={result?.status === "ok" ? null : (result?.status ?? null)}
          loaded={result !== null}
          pathname={pathname}
          onRetry={retry}
        />
      )}
    </UserNameContext.Provider>
  );
}

// 一覧の画面のユーザー名。ラウンド名と同じ操作で編集する。送る間は入力した名前を表示し、失敗したら保存済みの名前に戻して文言を出す。
export function UserNameEditor() {
  const t = useTranslations("teams");
  const { userName, changeUserName } = useUserName();
  const failureText = useFailureText();
  const mounted = useMountedRef();
  const [sending, setSending] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const headingId = useId();

  async function commit(next: string) {
    if (next === "") return;
    setFailure(null);
    setSending(next);
    const result = await changeUserName(next);
    if (!mounted.current) return;
    setSending(null);
    if (result.status !== "ok")
      setFailure(failureText("rename", result.status));
  }

  const shown = sending ?? userName ?? "";
  return (
    <section aria-labelledby={headingId}>
      <SectionHeading id={headingId}>{t("userName")}</SectionHeading>
      <InlineTextEditor
        value={shown}
        placeholder={t("userName")}
        editLabel={
          shown === ""
            ? t("userNameEdit")
            : t("userNameEditNamed", { name: shown })
        }
        inputLabel={t("userName")}
        className="ml-1.5"
        disabled={sending !== null}
        onCommit={(next) => void commit(next)}
      />
      {failure && (
        <p role="alert" className="text-destructive text-sm">
          {failure}
        </p>
      )}
    </section>
  );
}
