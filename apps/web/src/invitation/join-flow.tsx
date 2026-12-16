"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, Suspense, useState } from "react";
import type { FetchResult, WhenOnline } from "@/action";
import { useUserName, useUserNameInput } from "@/profile";
import { INVITE_PARAM } from "@/routes";
import { ScreenFrame } from "@/shell";
import {
  BusyButton,
  FetchState,
  NameForm,
  Skeleton,
  useFetchResult,
  useOperation,
} from "@/ui";
import { useInvitationNavigation } from "./invitation-context";
import { normalizeInviteCode } from "./invite-code";
import type { InviteMatch } from "./invite-match-types";

// 招待の先の1項目。項目名は先に描き、値は照会が終わるまで棒にする。
type JoinRow<T> = {
  label: string;
  value: (target: T) => ReactNode;
};

type JoinFlowProps<T> = {
  // 画面の見出しと、ヘッダーの戻る操作。
  title: string;
  back: ReactNode;
  // 招待の先の照会。渡るコードは正規化済みである。
  lookup: (code: string) => Promise<FetchResult<InviteMatch<T>>>;
  // 参加し、参加した先のIDを返す。
  join: (code: string) => Promise<FetchResult<InviteMatch<string>>>;
  whenOnline: WhenOnline;
  // 参加した先のIDから、移る先の経路を作る。
  joinedPathOf: (id: string) => string;
  // ユーザー名が無いとき、名前を決める理由。
  nameDescription: string;
  // 招待の先の項目。
  rows: readonly JoinRow<T>[];
  // 参加の確認の文。
  note: string;
  // 招待が使えないときに出す、戻る操作。
  exit: ReactNode;
};

// 参加の画面の本文の列。
function JoinBody({ children }: { children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <main className="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center gap-6 p-8">
        {children}
      </main>
    </div>
  );
}

// 招待の先の1項目。薄い文字の項目名と値を横に並べる。
function TargetRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-11 items-center gap-3 px-3 py-2 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

// 参加の画面。招待の先を照会して示し、「参加」で参加する。URLの招待コードは、ここで正規化する。ユーザー名が無ければ、名前を決めさせる。参加すると、参加の画面を置き換えて移る。
// 確定している見出し・項目名・文・「参加」は照会を待たずに描き、値の場所だけを棒にする。「参加」はコードだけで動くので、照会中も押せる。照会の後に招待が使えなくなっていれば、使えない表示にする。
export function JoinFlow<T>({ title, back, ...props }: JoinFlowProps<T>) {
  return (
    <ScreenFrame leading={back} title={title}>
      <JoinBody>
        {/* URLのクエリは、静的な枠の描画では読めない。 */}
        <Suspense>
          <JoinContent {...props} />
        </Suspense>
      </JoinBody>
    </ScreenFrame>
  );
}

function JoinContent<T>({
  lookup,
  join,
  whenOnline,
  joinedPathOf,
  nameDescription,
  rows,
  note,
  exit,
}: Omit<JoinFlowProps<T>, "title" | "back">) {
  const t = useTranslations("invitation");
  const profile = useTranslations("profile");
  const shared = useTranslations("shared");
  const navigation = useInvitationNavigation();
  const code = normalizeInviteCode(useSearchParams().get(INVITE_PARAM) ?? "");
  const name = useUserName();
  const { validate, save } = useUserNameInput();
  const { view, retry } = useFetchResult(() => lookup(code), whenOnline);
  const { pending, failure, run } = useOperation<
    "join",
    "offline" | "joinFailed"
  >();
  const [revoked, setRevoked] = useState(false);

  async function press() {
    const result = await run(
      "join",
      () => join(code),
      (sent) => {
        if (sent.status === "ok") return null;
        return sent.status === "offline" ? "offline" : "joinFailed";
      },
      (sent) => sent.status === "ok" && sent.data.matched,
    );
    if (result.status !== "ok") return;
    // 戻る操作で参加の画面に戻らないように、置き換えて移る。
    if (result.data.matched)
      navigation.replace(joinedPathOf(result.data.value));
    else setRevoked(true);
  }

  if (name.userName === null) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm">{nameDescription}</p>
        <NameForm
          label={profile("userName")}
          value=""
          submitLabel={profile("setupSubmit")}
          validate={validate}
          onSave={save}
        />
      </div>
    );
  }
  const unreadable =
    name.failure ?? (view.status === "ok" ? null : view.status);
  if (unreadable === "offline" || unreadable === "error") {
    return (
      <FetchState
        view={{ status: unreadable }}
        onRetry={() => {
          if (name.failure !== null) name.retry();
          if (view.status !== "ok" && view.status !== "loading") retry();
        }}
      />
    );
  }
  if (revoked || (view.status === "ok" && !view.data.matched)) {
    return (
      <div className="flex flex-col items-center gap-4 text-center text-sm">
        <p role="alert" className="text-balance">
          {t("unmatched")}
        </p>
        {exit}
      </div>
    );
  }
  const target =
    view.status === "ok" && view.data.matched ? view.data.value : null;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col [&>*:not(:last-child)]:border-b [&>*:not(:last-child)]:border-border">
        {rows.map((row) => (
          <TargetRow key={row.label} label={row.label}>
            {target === null ? (
              <Skeleton role="status" aria-busy="true" className="h-4 w-36" />
            ) : (
              row.value(target)
            )}
          </TargetRow>
        ))}
      </div>
      <p className="text-balance text-center text-muted-foreground text-sm">
        {note}
      </p>
      <BusyButton
        type="button"
        busy={pending !== null}
        onClick={() => void press()}
      >
        {t("join")}
      </BusyButton>
      {failure && (
        <p role="alert" className="text-center text-destructive text-sm">
          {failure === "offline" ? shared("offline") : t(failure)}
        </p>
      )}
    </div>
  );
}
