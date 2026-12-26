"use client";

import { Check, Copy, Plus, Share2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import type { FetchResult } from "@/action";
import type { Naming } from "@/profile";
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  Select,
  useOperation,
} from "@/ui";
import { useInvitation } from "./invitation-context";
import { activeInvite, formatInviteCode } from "./invite-code";
import type { InviteCode, InvitePeriodId, InvitePeriods } from "./invite-types";
import { QrCode } from "./qr-code";

// 写したことを示す時間。
const COPIED_MS = 1500;

// コードの領域と「招待コードを発行」のボタンは、同じ大きさ。
const AREA = "h-12 w-full shrink-0 rounded-2xl";

// 写し、成功したときだけ短い間`copied`を真にする。招待コードと招待リンクで同じ反応にする。
function useCopy() {
  const invitation = useInvitation();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return {
    copied,
    async copy(text: string) {
      if (!(await invitation.copy(text))) return;
      setCopied(true);
    },
  };
}

// コードの領域。どこを押しても、表示と同じ区切りのあるコードを写す。
function CodeCopy({ code }: { code: string }) {
  const { copied, copy } = useCopy();
  const shown = formatInviteCode(code);
  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      data-testid="invite-code"
      // コードを領域の中央に置くため、アイコンは右端に重ね、左右に同じ余白を取る。
      className={`${AREA} relative flex items-center justify-center bg-muted px-12`}
      onClick={() => void copy(shown)}
    >
      <span className="min-w-0 truncate font-semibold text-base tracking-wide">
        {shown}
      </span>
      <Icon
        aria-hidden="true"
        className={`absolute right-4 size-5 ${copied ? "text-green-600" : "text-muted-foreground"}`}
      />
    </button>
  );
}

// 招待リンクを端末の共有の機能で渡すアイコンの丸いボタン。共有の機能が無い端末では、URLを写す。
function LinkShare({ url, text }: { url: string; text: string }) {
  const t = useTranslations("invitation");
  const invitation = useInvitation();
  const { copied, copy } = useCopy();
  const Icon = copied ? Check : Share2;
  return (
    <Button
      type="button"
      variant="outline"
      aria-label={t("shareLink")}
      // QRコードのすぐ右に8px空けて置く。
      className="ml-2 size-12 justify-self-start rounded-full px-0"
      onClick={() =>
        void (invitation.canShare()
          ? invitation.share({ text, url })
          : copy(url))
      }
    >
      <Icon
        aria-hidden="true"
        className={`size-5 ${copied ? "text-green-600" : ""}`}
      />
    </Button>
  );
}

// 説明。1行が行頭に「・」を持つ1項目で、折り返した行は「・」の幅だけ下げる。
function Description({ text }: { text: string }) {
  return (
    <div className="text-muted-foreground text-xs">
      {text.split("\n").map((line) => (
        <p key={line} className="-indent-3 pl-3">
          {line}
        </p>
      ))}
    </div>
  );
}

// 期限の表示。無期限は「無期限」、期限は「Y/M/D H:mmまで有効」(文言の設定の時間帯)。
function Expiry({ expiresAt }: { expiresAt: string | null }) {
  const t = useTranslations("invitation");
  const format = useFormatter();
  if (expiresAt === null) return t("period.unlimited");
  return t("validUntil", {
    date: format.dateTime(new Date(expiresAt), {
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hourCycle: "h23",
    }),
  });
}

// 発行の前の、有効期間の選択欄と「招待コードを発行」のボタン。選んだ期間は呼び出し側が持つ。
function IssueForm<Seconds extends number | null>({
  periods,
  selected,
  onSelect: setSelected,
  busy,
  onIssue,
}: {
  periods: InvitePeriods<Seconds>;
  selected: InvitePeriodId;
  onSelect: (id: InvitePeriodId) => void;
  busy: boolean;
  onIssue: (seconds: Seconds) => void;
}) {
  const t = useTranslations("invitation");
  const option = periods.options.find((o) => o.id === selected);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span aria-hidden="true" className="text-muted-foreground text-sm">
          {t("periodLabel")}
        </span>
        <Select
          label={t("periodLabel")}
          labelHidden
          className="w-32"
          value={selected}
          onChange={setSelected}
          options={periods.options.map(({ id }) => ({
            value: id,
            label: t(`period.${id}`),
          }))}
        />
      </div>
      <Button
        type="button"
        variant="outline"
        className={AREA}
        disabled={busy}
        onClick={() => option && onIssue(option.seconds)}
      >
        <Plus aria-hidden="true" />
        {t("issue")}
      </Button>
    </>
  );
}

// 招待コードは発行ごとに新しくなるので、同じコードなら同じ招待である。
function sameInvite(a: InviteCode | null, b: InviteCode | null) {
  return a?.code === b?.code;
}

type InviteDialogProps<Seconds extends number | null> = {
  onClose: () => void;
  title: string;
  // 参加した人にできること。
  description: string;
  // 端末の共有に、招待リンクと一緒に渡す文。
  shareText: string;
  // 端末が持つ招待コードと期限。発行していなければnull。期限が過ぎていれば表示しない。
  invite: InviteCode | null;
  // 有効期間の選択肢。
  periods: InvitePeriods<Seconds>;
  // コードの参加の画面の経路。
  pathOf: (code: string) => string;
  // 選んだ有効期間の秒数(無期限を選べる機能ではnull)で発行し、発行したコードを返す。
  issue: (seconds: Seconds) => Promise<FetchResult<InviteCode>>;
  // 発行にユーザー名が要る招待で渡す。発行を押したときに名前を確かめ、決めたら続けて発行する。
  naming?: Naming;
  // コードを無効化する。
  invalidate: () => Promise<FetchResult<unknown>>;
  // 発行・無効化の成功の後に、呼び出し側が持つコードを最新にする。
  onChanged: () => void;
};

// 招待のダイアログ。開いている間だけ描く。発行の前は有効期間の選択と発行のボタン、後はQRコード、コード、招待リンクの共有と、期限と枠付きの「無効化」を1行で中央に並べて出す。
// コードは呼び出し側が持つ値を即座に出す。発行・無効化の成功は、応答から決めた表示を重ね、呼び出し側へ最新にするよう知らせる。失敗と通信できない場合は、表示を変えない(同じ操作を再試行できる)。
export function InviteDialog<Seconds extends number | null>({
  onClose,
  title,
  description,
  shareText,
  invite: held,
  periods,
  pathOf,
  issue,
  naming,
  invalidate,
  onChanged,
}: InviteDialogProps<Seconds>) {
  const t = useTranslations("invitation");
  const shared = useTranslations("shared");
  const invitation = useInvitation();
  const { pending, failure, run } = useOperation<true, string>();
  // 選んだ有効期間は、発行と無効化をしても、ダイアログを閉じるまで保つ。
  const [selected, setSelected] = useState<InvitePeriodId>(periods.initialId);
  // 操作の応答から決めた表示するコード。無ければ、呼び出し側の値を表示する。
  // 決めた時点の呼び出し側の値(`base`)を持ち、呼び出し側の値が変わったら捨てる。
  const [shown, setShown] = useState<{
    invite: InviteCode | null;
    base: InviteCode | null;
  } | null>(null);
  const urlOf = (code: string) => invitation.urlOf(pathOf(code));
  const current = shown && sameInvite(shown.base, held) ? shown : null;
  const invite = activeInvite(current ? current.invite : held, Date.now());
  const busy = pending !== null;

  async function change<T>(
    operation: "issue" | "invalidate",
    send: () => Promise<FetchResult<T> | { status: "cancelled" }>,
    decide: (data: T) => InviteCode | null,
  ) {
    const result = await run(true, send, (sent) => {
      if (sent.status === "ok" || sent.status === "cancelled") return null;
      if (sent.status === "offline") return shared("offline");
      return operation === "issue" ? t("issueFailed") : t("invalidateFailed");
    });
    if (result.status !== "ok") return;
    setShown({ invite: decide(result.data), base: held });
    onChanged();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent data-testid="invite-dialog">
        <div className="flex flex-col gap-2">
          <div className="flex h-8 items-center">
            <DialogTitle className="font-semibold">{title}</DialogTitle>
          </div>
          <Description text={description} />
          {invite === null ? (
            <IssueForm
              periods={periods}
              selected={selected}
              onSelect={setSelected}
              busy={busy}
              onIssue={(seconds) =>
                void change(
                  "issue",
                  async () => {
                    const named = await naming?.ensure();
                    return named && named.status !== "ok"
                      ? named
                      : issue(seconds);
                  },
                  (issued) => issued,
                )
              }
            />
          ) : (
            <>
              {/* QRコードは中央に置き(最大11rem。狭いときは列の幅に縮む)、右の余白の上下中央に共有のボタンを置く。 */}
              <div className="grid grid-cols-[1fr_minmax(0,11rem)_1fr] items-center">
                <div className="col-start-2 min-w-0">
                  <QrCode url={urlOf(invite.code)} />
                </div>
                <LinkShare url={urlOf(invite.code)} text={shareText} />
              </div>
              <CodeCopy code={invite.code} />
              <div className="flex items-center justify-center gap-3">
                <span className="text-muted-foreground text-sm">
                  <Expiry expiresAt={invite.expiresAt} />
                </span>
                <Button
                  type="button"
                  variant="outline"
                  className="h-7 gap-1 rounded-[min(var(--radius-md),12px)] text-[0.8rem]"
                  disabled={busy}
                  onClick={() =>
                    void change("invalidate", invalidate, () => null)
                  }
                >
                  {t("invalidate")}
                </Button>
              </div>
            </>
          )}
          {failure && (
            <p role="alert" className="text-destructive text-sm">
              {failure}
            </p>
          )}
        </div>
        {/* 名前の設定を閉じる押下で招待のダイアログが閉じないように、中に描く。 */}
        {naming?.dialog}
      </DialogContent>
    </Dialog>
  );
}
