"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { BusyButton } from "@/ui";
import { useSheetReading } from "./sheet-reading-context";
import type { SheetRead } from "./sheet-round";

// 部品の準備ができたかを確かめる間隔(ミリ秒)。
const POLL_MILLISECONDS = 2000;

type Status =
  | "preparing"
  | "unsupported"
  | "ready"
  | "reading"
  | "nothing"
  | "failed";

// 開始の画面の「写真から記録」。写真を選ぶ(端末の写真か、その場の撮影)と、端末の中で読み、読めた距離と矢でラウンドを始める。
// 部品の取得が終わるまでは「準備中」で、押せない。読んだ結果は、専用の画面で確かめず、詳細で直す。
export function SheetReadingAction({
  start,
  pollMilliseconds = POLL_MILLISECONDS,
}: {
  // 読んだ距離でラウンドを始め、作ったラウンドのIDを移る前に渡す。移ったら真。
  start(
    read: SheetRead,
    onCreated: (roundId: string) => void,
  ): Promise<boolean>;
  pollMilliseconds?: number;
}) {
  const t = useTranslations("rounds");
  const reading = useSheetReading();
  const [status, setStatus] = useState<Status>("preparing");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const version = await reading.version().catch(() => null);
      if (!active) return;
      if (version !== null) {
        // 認識の用意(モデルの読み込みとシェーダーの用意)が終わってから押せるようにする。用意に失敗しても、読むときにもう一度試す。
        await reading.warmUp().catch(() => {});
        if (!active) return;
        setStatus((current) => (current === "preparing" ? "ready" : current));
        return;
      }
      timer = setTimeout(check, pollMilliseconds);
    };
    void (async () => {
      // WebGPUを使えない端末は、部品を取得せず、使えないと伝える。
      if ((await reading.support().catch(() => "none")) === "none") {
        if (active) setStatus("unsupported");
        return;
      }
      await reading.requestPreparation().catch(() => {});
      await check();
    })();
    return () => {
      active = false;
      clearTimeout(timer);
      reading.release();
    };
  }, [reading, pollMilliseconds]);

  async function read(photo: File) {
    setStatus("reading");
    try {
      const result = await reading.read(photo);
      if (result.kind === "read") {
        const moved = await start(result.read, (roundId) =>
          reading.origins.record(roundId, result.version),
        );
        if (!moved) setStatus("ready");
        return;
      }
      setStatus(
        result.kind === "nothing"
          ? "nothing"
          : result.kind === "unsupported"
            ? "unsupported"
            : "preparing",
      );
    } catch {
      setStatus("failed");
    }
  }

  const busy = status === "reading";
  const notice =
    status === "unsupported"
      ? "sheetReadUnsupported"
      : status === "preparing"
        ? "sheetReadPreparingNotice"
        : status === "reading"
          ? "sheetReadReading"
          : status === "nothing"
            ? "sheetReadNothing"
            : status === "failed"
              ? "sheetReadFailed"
              : null;
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        data-testid="sheet-photo-input"
        onChange={(event) => {
          const photo = event.target.files?.[0];
          event.target.value = "";
          if (photo) void read(photo);
        }}
      />
      <BusyButton
        type="button"
        variant="outline"
        busy={busy || status === "preparing" || status === "unsupported"}
        spinner={busy}
        data-testid="sheet-read-button"
        onClick={() => input.current?.click()}
      >
        {status === "preparing" ? t("sheetReadPreparing") : t("sheetReadStart")}
      </BusyButton>
      {notice && (
        <p className="text-center text-sm" role="status">
          {t(notice)}
        </p>
      )}
    </>
  );
}
