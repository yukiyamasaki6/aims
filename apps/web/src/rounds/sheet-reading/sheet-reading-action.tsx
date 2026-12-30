"use client";

import { Camera } from "lucide-react";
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

// 長押しとみなす時間(ミリ秒)。
const LONG_PRESS_MILLISECONDS = 500;

// 開始の画面の、カメラのボタン。押すと、その場で撮影し(スマートフォンは撮影の画面)、長押しすると、端末の中の写真を選べる。撮った(選んだ)写真を端末の中で読み、読めた距離と矢でラウンドを始める。
// 部品の取得と認識の用意が終わるまでと、WebGPUを使えない端末では、ボタンを出さない(使えない端末では、使えないことだけを伝える)。読んだ結果は、専用の画面で確かめず、詳細で直す。
// 行の中のボタンと、行の下の案内を、続けて返す(呼び出し側は、折り返せる行に置く)。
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
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const pressedAt = useRef<number | null>(null);
  const longPressed = useRef(false);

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
      if (!(await reading.support().catch(() => false))) {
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

  const choose = (event: React.ChangeEvent<HTMLInputElement>) => {
    const photo = event.target.files?.[0];
    event.target.value = "";
    if (photo) void read(photo);
  };
  const busy = status === "reading";
  const notice =
    status === "unsupported"
      ? "sheetReadUnsupported"
      : status === "reading"
        ? "sheetReadReading"
        : status === "nothing"
          ? "sheetReadNothing"
          : status === "failed"
            ? "sheetReadFailed"
            : null;
  const shown = status !== "preparing" && status !== "unsupported";
  return (
    <>
      {shown && (
        <>
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            data-testid="sheet-camera-input"
            onChange={choose}
          />
          <input
            ref={library}
            type="file"
            accept="image/*"
            className="hidden"
            data-testid="sheet-photo-input"
            onChange={choose}
          />
          <BusyButton
            type="button"
            variant="outline"
            size="icon"
            busy={busy}
            spinner={false}
            aria-label={t("sheetReadCamera")}
            title={t("sheetReadCameraHint")}
            data-testid="sheet-read-button"
            className="shrink-0 select-none"
            onPointerDown={() => {
              pressedAt.current = Date.now();
              longPressed.current = false;
            }}
            onPointerUp={() => {
              const at = pressedAt.current;
              pressedAt.current = null;
              if (at !== null && Date.now() - at >= LONG_PRESS_MILLISECONDS) {
                longPressed.current = true;
                library.current?.click();
              }
            }}
            onContextMenu={(event) => event.preventDefault()}
            onClick={() => {
              if (longPressed.current) longPressed.current = false;
              else camera.current?.click();
            }}
          >
            <Camera className={busy ? "animate-pulse" : undefined} />
          </BusyButton>
        </>
      )}
      {notice && (
        <p className="w-full text-center text-sm" role="status">
          {t(notice)}
        </p>
      )}
    </>
  );
}
