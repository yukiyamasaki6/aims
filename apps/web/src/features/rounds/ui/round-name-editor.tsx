"use client";

import { useTranslations } from "next-intl";
import { InlineTextEditor } from "@/components/inline-text-editor";
import type { RoundConfig } from "../domain/round-config";
import { NAME_MAX_LENGTH } from "../domain/round-constants";
import type { SyncOperation } from "../domain/sync-events";
import { useRoundProcedures } from "./rounds-context";

// 箱の左を、ヘッダーのタイトルの左の余白(6px)のうち3pxだけ左へ出す。残る3pxは、入力欄のフォーカスの縁(3px)がタイトルの枠で切れない余裕である。「戻る」の文字の右端から名前の文字の左端までは、間隔2px+余白6px-3px+箱の左の余白と枠線6px＝11pxで、アイコンと同じ約10pxになる。
const NAME_OFFSET = "-ml-[3px]";

// ヘッダーのラウンド名。表示と編集は共有の部品が持ち、編集を始めたときの名前と異なる確定のときだけ、操作を積む。
export function RoundNameEditor({
  roundId,
  config,
  enqueue,
}: {
  roundId: string;
  config: RoundConfig;
  enqueue: (operation: SyncOperation) => void;
}) {
  const t = useTranslations("rounds");
  const { ids } = useRoundProcedures();
  const named = config.name !== "";
  return (
    <InlineTextEditor
      value={config.name}
      placeholder={t("roundNamePlaceholder")}
      editLabel={
        named
          ? t("roundNameEditNamed", { name: config.name })
          : t("roundNameEdit")
      }
      inputLabel={t("roundConfigName")}
      maxLength={NAME_MAX_LENGTH}
      displayTestId="round-name-display"
      inputTestId="round-name-input"
      className={NAME_OFFSET}
      onCommit={(next) =>
        enqueue({
          type: "round.updated",
          eventId: ids.next(),
          roundId,
          changes: { name: next },
        })
      }
    />
  );
}
