"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { type FetchResult, useOperation, type WhenOnline } from "@/action";
import {
  BusyButton,
  cn,
  FetchState,
  ROW_SEPARATOR_CLASS,
  Skeleton,
  useFetchResult,
} from "@/ui";
import type { InviteMatch } from "./invite-match-types";

type JoinFlowProps<T> = {
  // 正規化した招待コード。空なら、一致する招待は無い。
  code: string;
  // 招待の先の照会。
  lookup: (code: string) => Promise<FetchResult<InviteMatch<T>>>;
  // 参加し、参加した先のIDを返す。
  join: (code: string) => Promise<FetchResult<InviteMatch<string>>>;
  whenOnline: WhenOnline;
  onJoined: (id: string) => void;
  // 招待が使えないときに出す、戻る操作。
  exit: ReactNode;
  // 招待の先の表示。
  children: (target: T) => ReactNode;
};

// 参加の画面の本文の列。
export function JoinBody({ children }: { children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <main className="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center gap-6 p-8">
        {children}
      </main>
    </div>
  );
}

// 招待の先の1項目。薄い文字の項目名と値を横に並べる。`RowList`の中に置く。
export function TargetRow({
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

// 招待の先を照会して示し、「参加」で参加する。照会の後に招待が使えなくなっていれば、使えない表示にする。
export function JoinFlow<T>({
  code,
  lookup,
  join,
  whenOnline,
  onJoined,
  exit,
  children,
}: JoinFlowProps<T>) {
  const t = useTranslations("invitation");
  const shared = useTranslations("shared");
  const { view, retry } = useFetchResult(
    async (): Promise<FetchResult<InviteMatch<T>>> =>
      code === "" ? { status: "ok", data: { matched: false } } : lookup(code),
    whenOnline,
  );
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
    if (result?.status !== "ok") return;
    if (result.data.matched) onJoined(result.data.value);
    else setRevoked(true);
  }

  if (view.status !== "ok") {
    return (
      <FetchState
        view={view}
        onRetry={retry}
        loading={
          <div className="flex flex-col gap-4">
            <div>
              {[0, 1, 2].map((row) => (
                <div
                  key={row}
                  className={cn(
                    "flex h-11 items-center px-3",
                    ROW_SEPARATOR_CLASS,
                  )}
                >
                  <Skeleton className="h-4 w-36" />
                </div>
              ))}
            </div>
            <Skeleton className="mx-auto my-0.5 h-4 w-36" />
            <Skeleton className="h-8 rounded-lg" />
          </div>
        }
      />
    );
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
  return (
    <div className="flex flex-col gap-4">
      {children(view.data.value)}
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
