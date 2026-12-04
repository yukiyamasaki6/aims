"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { RoundScreen } from "../application/round-window";
import { completionConfirmation } from "../domain/round-progress";
import type { RoundState } from "../domain/round-tables";
import { summarizeRound } from "../domain/scorecard-scoring";
import { shotAt } from "../domain/shot-cell";
import type { SyncOperation } from "../domain/sync-events";
import { BottomFrame } from "./bottom-frame";
import { CompleteRoundBar } from "./complete-round-bar";
import { DistanceSection } from "./distance-section";
import { KeypadButtons } from "./keypad-buttons";
import { KeypadPanel } from "./keypad-panel";
import { ReadOnlyRoundConfig, RoundConfigPanel } from "./round-config-panel";
import { RoundDetailFrame } from "./round-detail-frame";
import { RoundMembersDialog, useMembersDialog } from "./round-members-dialog";
import { RoundMenu } from "./round-menu";
import { RoundNameEditor } from "./round-name-editor";
import { RoundShareButton } from "./round-share-button";
import { RoundSummaryBar } from "./round-summary-bar";
import { SavePresetDialog } from "./save-preset-dialog";
import { ShooterSelect } from "./shooter-select";
import { type ScorecardModel, useScorecard } from "./use-scorecard";

export function ScorecardClient({
  roundId,
  screen,
  append,
}: {
  roundId: string;
  screen: RoundScreen;
  // 操作を追記し、追記の直後の画面の状態を返す。
  append: (operation: SyncOperation) => RoundState;
}) {
  const model = useScorecard({ roundId, screen, append });
  // 所有者のダイアログは、ヘッダーの共有のボタンと、射手の選択欄の「射手を登録」から開く。
  const members = useMembersDialog();
  const { sync, keypad, targetFaces } = model;
  // 読むだけのときは、ラウンドを変える操作と、テンキー、完了の帯を出さない。
  const { shots, readOnly } = sync.state;
  // テンキーは指すマスがあるか、格納の待ち(直近の距離を保持)のときだけ付く。一度も指していないときは距離が無く、付かない。
  const keypadButtons = keypad.keypadDistance && (
    <KeypadButtons
      keypadDistance={keypad.keypadDistance}
      targetFaces={targetFaces}
      clearable={
        model.pointer !== null && shotAt(shots, model.pointer) !== undefined
      }
      history={model.history}
      input={model.input}
    />
  );

  const shooterSelect = keypad.keypadDistance && (
    <ShooterSelect input={model.input} onManage={members.openDialog} />
  );

  return (
    // h-fullにすることで、この行の高さがヘッダーの下の本文領域の高さ
    // （--app-heightからヘッダー分を除いた高さ）に一致する。KeypadPanelはこの行の
    // flexアイテムとしてデフォルトのstretchで高さを得ており、この値が
    // 正しくないと横向き時にパネル下端が画面外へはみ出す（h-screen固定に
    // していた際の不具合）。縦の列の中で、完了の帯・テンキーは
    // スクロール領域（<main>）の外に置き、<main>がその間の高さで内部スクロール
    // する。<main>の矩形が、行が見える範囲そのものになる。
    <RoundDetailFrame
      title={<ScorecardTitle model={model} />}
      actions={<ScorecardActions model={model} onShare={members.openDialog} />}
    >
      <div data-hydrated={model.hydrated} className="@container flex h-full">
        <div className="flex min-w-0 flex-1 flex-col">
          <main
            ref={keypad.observeContainer}
            data-follow-container
            className="flex min-h-0 flex-1 flex-col overflow-y-auto"
          >
            <div className="mx-auto flex w-full max-w-xl flex-1 flex-col">
              <ScorecardBody model={model} />
            </div>
          </main>

          {readOnly ? (
            <ReadOnlyOwners names={sync.state.ownerNames} />
          ) : (
            <ScorecardBottom model={model} shooterSelect={shooterSelect}>
              {keypadButtons}
            </ScorecardBottom>
          )}
        </div>
        {!readOnly && keypad.isLandscape && (
          <KeypadPanel
            open={keypad.keypadOpen}
            onNodeChange={keypad.setKeypadNode}
            onClose={keypad.closeKeypad}
            shooterSelect={shooterSelect}
          >
            {keypadButtons}
          </KeypadPanel>
        )}
        {!readOnly && <ScorecardMembers model={model} dialog={members} />}
      </div>
    </RoundDetailFrame>
  );
}

// ヘッダーのラウンド名。読むだけでなければ編集できる。
function ScorecardTitle({ model }: { model: ScorecardModel }) {
  const { sync } = model;
  const { roundConfig, readOnly } = sync.state;
  if (readOnly) return roundConfig.name;
  return (
    <RoundNameEditor
      roundId={model.roundId}
      config={roundConfig}
      enqueue={sync.append}
    />
  );
}

function ScorecardMembers({
  model,
  dialog,
}: {
  model: ScorecardModel;
  dialog: ReturnType<typeof useMembersDialog>;
}) {
  const { owners } = model.sync.state;
  return (
    <RoundMembersDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      roundId={model.roundId}
      owners={owners}
    />
  );
}

// ヘッダーの操作。プリセット保存と、(読むだけでなければ)共有とラウンドのメニュー。
function ScorecardActions({
  model,
  onShare,
}: {
  model: ScorecardModel;
  onShare: () => void;
}) {
  const { sync, targetFaces } = model;
  const { roundConfig, distances, owners, readOnly } = sync.state;
  return (
    <>
      <SavePresetDialog
        roundName={roundConfig.name}
        format={roundConfig.format}
        bowType={roundConfig.bowType}
        distances={distances}
        targetFaces={targetFaces}
      />
      {!readOnly && (
        <>
          <RoundShareButton onClick={onShare} />
          <RoundMenu roundId={model.roundId} shared={owners.length > 1} />
        </>
      )}
    </>
  );
}

// 読むだけで開いたラウンドの所有者の名前。完了の帯とテンキーの代わりに、左下に出す。
function ReadOnlyOwners({ names }: { names: string[] }) {
  const t = useTranslations("rounds");
  if (names.length === 0) return null;
  return (
    <div className="shrink-0 border-t">
      <p className="mx-auto w-full max-w-xl px-8 py-3 text-muted-foreground text-sm">
        {names.join(t("historyOwnerSeparator"))}
      </p>
    </div>
  );
}

// 完了の帯と、縦向きのテンキー。
function ScorecardBottom({
  model,
  shooterSelect,
  children,
}: {
  model: ScorecardModel;
  shooterSelect: ReactNode;
  children: ReactNode;
}) {
  const { status, distances, shots } = model.sync.state;
  return (
    <BottomFrame
      keypad={model.keypad}
      shooterSelect={shooterSelect}
      completeBar={
        <CompleteRoundBar
          status={status}
          confirmation={completionConfirmation(distances, shots)}
          onComplete={model.onComplete}
        />
      }
    >
      {children}
    </BottomFrame>
  );
}

// ラウンドの設定、合計、距離ごとのカード。
function ScorecardBody({ model }: { model: ScorecardModel }) {
  const t = useTranslations("rounds");
  const { sync, editing, input, targetFaces } = model;
  const { roundConfig, distances, shots, readOnly } = sync.state;

  return (
    <div className="flex flex-1 flex-col gap-6 px-8 pt-4 pb-8">
      {readOnly ? (
        <ReadOnlyRoundConfig config={roundConfig} />
      ) : (
        <RoundConfigPanel
          roundId={model.roundId}
          initial={roundConfig}
          defaultExpanded={model.initiallyEmpty && model.inProgress}
          hasUnmarkedDistances={distances.some((d) => !d.is_marked)}
          enqueue={sync.append}
        />
      )}
      <RoundSummaryBar
        roundSummary={summarizeRound(distances, targetFaces, shots)}
      />

      <div className="flex flex-col gap-4">
        {distances.map((d) => (
          <DistanceSection
            key={d.id}
            distance={d}
            distances={distances}
            shots={shots}
            targetFaces={targetFaces}
            roundFormat={roundConfig.format}
            roundBowType={roundConfig.bowType}
            readOnly={readOnly}
            editing={editing.editingDistanceId === d.id}
            pointer={model.pointer}
            onToggleEditing={() => editing.toggleDistanceEditing(d.id)}
            onSaved={editing.handleDistanceSaved}
            // 削除は追記の直後に画面へ反映され、距離のカードが消えて編集のダイアログも閉じる。削除した距離を指していたマスは、reconcilePointerが外す。
            onDeleted={() => model.history.discardDistance(d.id)}
            enqueue={sync.append}
            onSelectCell={input.selectCell}
            onLinesChange={model.keypad.follow}
          />
        ))}
        {!readOnly && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            data-testid="add-distance-button"
            onClick={editing.handleAddDistance}
            className="h-12 border-dashed"
          >
            <Plus />
            {t("addDistance")}
          </Button>
        )}
      </div>
    </div>
  );
}
