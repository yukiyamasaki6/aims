"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, Suspense, useState } from "react";
import type { FetchResult, WhenOnline } from "@/action";
import { useNaming } from "@/profile";
import { ScreenFrame, useArrival } from "@/shell";
import { BusyButton, FetchState, useFetchResult, useOperation } from "@/ui";
import { useInvitationNavigation } from "./invitation-context";
import { inviteCodeOf } from "./invite-code";
import type { InviteMatch } from "./invite-types";

// 招待の先の1項目。
type JoinRow<T> = {
  label: string;
  value: (target: T) => ReactNode;
};

type JoinFlowProps<T> = {
  // 画面の見出しと、ヘッダーの戻る操作。
  title: string;
  back: ReactNode;
  // 画面の準備で照会した結果を受け取る鍵。コードは正規化済みである。
  arrivalKeyOf: (code: string) => string;
  // 招待の先の照会の取り直し。渡るコードは正規化済みである。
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

// 参加の画面。画面の準備で照会した招待の先を示し、「参加」で参加する。ユーザー名が無ければ、「参加」を押したときに名前を決めさせ、続けて参加する。参加すると、参加の画面を置き換えて移る。押した後に画面を移す別の操作があれば、参加しても移らない。
// 招待が使えなければ項目名・文・「参加」は無いので、照会の結果が届くまでは題名と戻る操作だけを描く。照会の後に招待が使えなくなっていれば、使えない表示にする。
export function JoinFlow<T>({ title, back, ...props }: JoinFlowProps<T>) {
  return (
    <ScreenFrame leading={back} title={title}>
      <JoinBody>
        {/* URLのクエリは、静的な枠の描画では読めない。 */}
        <Suspense>
          <JoinArrival {...props} />
        </Suspense>
      </JoinBody>
    </ScreenFrame>
  );
}

// 照会の結果が届いたら本文を描く。
function JoinArrival<T>(props: Omit<JoinFlowProps<T>, "title" | "back">) {
  const code = inviteCodeOf(useSearchParams());
  return <JoinCode key={code} code={code} {...props} />;
}

type JoinCodeProps<T> = Omit<JoinFlowProps<T>, "title" | "back"> & {
  code: string;
};

function JoinCode<T>(props: JoinCodeProps<T>) {
  const looked = useArrival<FetchResult<InviteMatch<T>>>(
    useInvitationNavigation(),
    props.arrivalKeyOf(props.code),
  );
  return looked && <JoinContent {...props} looked={looked} />;
}

function JoinContent<T>({
  code,
  looked,
  lookup,
  join,
  whenOnline,
  joinedPathOf,
  nameDescription,
  rows,
  note,
  exit,
}: JoinCodeProps<T> & { looked: FetchResult<InviteMatch<T>> }) {
  const t = useTranslations("invitation");
  const shared = useTranslations("shared");
  const navigation = useInvitationNavigation();
  const naming = useNaming({
    description: nameDescription,
    submitLabel: t("nameSetupSubmit"),
  });
  const { view, retrying, reload } = useFetchResult(
    () => lookup(code),
    whenOnline,
    looked,
  );
  const { pending, failure, run } = useOperation<
    "join",
    "offline" | "joinFailed"
  >();
  const [revoked, setRevoked] = useState(false);

  async function press() {
    const isLast = navigation.begin();
    const { sent } = await run(
      "join",
      async () => {
        const named = await naming.ensure();
        if (named.status !== "ok") return { sent: named, moved: false };
        const sent = await join(code);
        // 戻る操作で参加の画面に戻らないように、置き換えて移る。
        const moved =
          sent.status === "ok" &&
          sent.data.matched &&
          isLast() &&
          (await navigation.replace(joinedPathOf(sent.data.value)));
        return { sent, moved };
      },
      ({ sent }) => {
        if (sent.status === "ok" || sent.status === "cancelled") return null;
        return sent.status === "offline" ? "offline" : "joinFailed";
      },
      ({ moved }) => moved,
    );
    if (sent.status === "ok" && "data" in sent && !sent.data.matched)
      setRevoked(true);
  }

  // 招待の先の照会の結果で変わる本文。
  function body() {
    if (view.status !== "ok") {
      return <FetchState view={view} retrying={retrying} onRetry={reload} />;
    }
    if (revoked || !view.data.matched) {
      return (
        <div className="flex flex-col items-center gap-4 text-center text-sm">
          <p role="alert" className="text-balance">
            {t("unmatched")}
          </p>
          {exit}
        </div>
      );
    }
    const target = view.data.value;
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col [&>*:not(:last-child)]:border-b [&>*:not(:last-child)]:border-border">
          {rows.map((row) => (
            <TargetRow key={row.label} label={row.label}>
              {row.value(target)}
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

  return (
    <>
      {body()}
      {/* 照会の結果が変わっても、名前の設定が消えないように、本文の分岐の外に描く。 */}
      {naming.dialog}
    </>
  );
}
