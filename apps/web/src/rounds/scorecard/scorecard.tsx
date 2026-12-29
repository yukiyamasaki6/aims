"use client";

import { ChartColumn, Plus, Table } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useId, useState } from "react";
import {
  ROUND_ASSIGN_PARAM,
  ROUND_ASSIGN_VALUE,
  ROUNDS_PATH,
  roundPath,
} from "@/routes";
import { Button, ConfirmDialog, cn, FilterPanel, FilterToggle } from "@/ui";
import { useRoundRecords } from "../ledger";
import { RoundMembersDialog } from "../membership";
import { useRoundOrigin } from "../parts";
import {
  type Distance,
  distanceChangesOf,
  isRoundInProgress,
  type RoundOwner,
  type RoundState,
  type ScoreSummary,
  summarizeRound,
  type TargetFaceOption,
} from "../rules";
import { AnalysisFilter } from "./analysis-filter";
import { BlankBaleCounter } from "./blank-bale-counter";
import { DistanceCard, TopScores } from "./distance-card";
import { DistanceDialog } from "./distance-dialog";
import {
  BottomFrame,
  KeypadButtons,
  KeypadPanel,
  ShooterSelect,
} from "./keypad";
import { completionConfirmation } from "./pointer";
import { RoundAnalysis } from "./round-analysis";
import { RoundConfigPanel } from "./round-config-panel";
import { DetailFrame, HEADER_TEXT_BUTTON_CLASS } from "./round-detail-frame";
import { SavePresetDialog } from "./save-preset-dialog";
import { formatAverage } from "./score-colors";
import { useScorecardDeps } from "./scorecard-context";
import { RoundInviteButton, RoundMenu } from "./scorecard-header";
import { Stat } from "./stat";
import { useAnalysisSelection } from "./use-analysis-selection";
import { type KeypadLayout, useKeypad } from "./use-keypad";
import { type ShotInput, useShotInput } from "./use-shot-input";

type DetailView = "record" | "analysis";

type ScorecardProps = {
  roundId: string;
  state: RoundState;
  targetFaces: TargetFaceOption[];
};

// 表示できるラウンドの画面。ラウンドの変更は、記録の持ち主の意図として渡す(表示中だけ描くため、意図は表示中にだけ起きる)。
export function Scorecard({ roundId, state, targetFaces }: ScorecardProps) {
  // 読むだけのラウンドは、入力中でも矢を指さず、設定のダイアログを開かない。
  const inProgress = isRoundInProgress(state) && !state.readOnly;
  const input = useShotInput(roundId, state, inProgress);
  const keypad = useKeypad({ ...input.input, distances: state.distances });
  // 所有者のダイアログは、ヘッダーのメニューと射手の選択欄の「射手を登録」、参加の直後に開く。近射は射手を記録しないので、どれも出さず、開かない。
  const [membersOpen, setMembersOpen] = useState(false);
  useAssignmentAfterJoin(
    roundId,
    state.owners,
    state.mode === "target" ? () => setMembersOpen(true) : null,
  );
  const { readOnly } = state;
  const [view, setView] = useState<DetailView>("record");
  const analysisSelection = useAnalysisSelection(state);
  const analysis = view === "analysis";
  const filterId = useId();
  // テンキーの中身と射手の選択欄。指すマスがあるか、格納の動きの間(直近の距離を保持)だけ付く。一度も指していないときは距離が無く、付かない。
  const distance = keypad.keypadDistance;
  const keypadContent = (topRow: ReactNode) =>
    distance ? (
      <KeypadButtons
        topRow={topRow}
        keypadDistance={distance}
        targetFaces={targetFaces}
        shots={state.shots}
        targetInput={keypad.targetInput}
        input={input}
      />
    ) : (
      topRow
    );
  const shooterSelect = distance && (
    <ShooterSelect
      owners={state.owners}
      input={input}
      onManage={() => setMembersOpen(true)}
    />
  );
  return (
    <DetailFrame
      switcher={
        state.mode === "target" && (
          <DetailViewSwitch value={view} onChange={setView} />
        )
      }
      actions={
        <ScorecardActions
          analysisFilter={
            analysis && {
              panelId: filterId,
              open: analysisSelection.open,
              onToggle: analysisSelection.toggleOpen,
            }
          }
          roundId={roundId}
          state={state}
          targetFaces={targetFaces}
          onShooters={() => setMembersOpen(true)}
        />
      }
    >
      <div className="@container flex h-full flex-col">
        <div className="relative min-h-0 flex-1">
          {/* 分析の間も記録は描いたままにして隠し、指すマス、ダイアログの開閉、スクロールの位置を保つ。隠した直後は開閉の遷移を持つ部品が残るので、分析は背景を塗って覆う。 */}
          <div
            className="isolate flex h-full"
            style={analysis ? { visibility: "hidden" } : undefined}
          >
            <div className="flex min-w-0 flex-1 flex-col">
              <ScrollArea keypad={keypad}>
                <ScorecardBody
                  roundId={roundId}
                  state={state}
                  targetFaces={targetFaces}
                  inProgress={inProgress}
                  input={input}
                />
              </ScrollArea>
              {!readOnly && (
                <BottomFrame
                  keypad={keypad}
                  onClose={input.closeKeypad}
                  shooterSelect={shooterSelect}
                  completeBar={
                    <CompleteRoundBar roundId={roundId} state={state} />
                  }
                >
                  {keypadContent}
                </BottomFrame>
              )}
            </div>
            {!readOnly && keypad.isLandscape && (
              <KeypadPanel
                keypad={keypad}
                onClose={input.closeKeypad}
                shooterSelect={shooterSelect}
              >
                {keypadContent}
              </KeypadPanel>
            )}
          </div>
          {analysis && (
            <AnalysisView
              panelId={filterId}
              state={state}
              targetFaces={targetFaces}
              selection={analysisSelection}
            />
          )}
        </div>
        {readOnly && <ReadOnlyOwners owners={state.owners} />}
        {!readOnly && (
          <RoundMembersDialog
            open={membersOpen}
            onOpenChange={setMembersOpen}
            roundId={roundId}
            owners={state.owners}
          />
        )}
      </div>
    </DetailFrame>
  );
}

// 分析の表示。条件の領域(縦長は上、横長は右の列)と、スクロールする分析を並べる。距離が無ければ、領域を置かない。
function AnalysisView({
  panelId,
  state,
  targetFaces,
  selection,
}: {
  panelId: string;
  state: RoundState;
  targetFaces: TargetFaceOption[];
  selection: ReturnType<typeof useAnalysisSelection>;
}) {
  const t = useTranslations("rounds");
  return (
    <div className="@container absolute inset-0 flex min-h-0 flex-col bg-background landscape:flex-row">
      {state.distances.length > 0 && (
        <FilterPanel
          label={t("analysisFilterTitle")}
          open={selection.open}
          panelId={panelId}
        >
          <AnalysisFilter
            state={state}
            targetFaces={targetFaces}
            selection={selection}
          />
        </FilterPanel>
      )}
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-8 pt-4 pb-8">
          <RoundAnalysis
            state={state}
            targetFaces={targetFaces}
            selection={selection}
          />
        </div>
      </main>
    </div>
  );
}

// ヘッダーの、記録と分析を移るボタン。移る先をアイコンと名前で示す。
function DetailViewSwitch({
  value,
  onChange,
}: {
  value: DetailView;
  onChange: (value: DetailView) => void;
}) {
  const t = useTranslations("rounds");
  const next: DetailView = value === "record" ? "analysis" : "record";
  const Icon = next === "analysis" ? ChartColumn : Table;
  return (
    <button
      type="button"
      data-testid={`detail-view-${next}`}
      onClick={() => onChange(next)}
      className={cn(
        HEADER_TEXT_BUTTON_CLASS,
        "gap-1 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
      )}
    >
      <Icon aria-hidden="true" className="size-4" />
      {t(`detailViewGo.${next}`)}
    </button>
  );
}

// 参加の直後(URLの印)は、自分を含む所有者を読み込んだ時点で1度だけ、番号が無ければ`open`を呼び、印の無いURLに書き直す。`open`がnullなら開かずに書き直す。
function useAssignmentAfterJoin(
  roundId: string,
  owners: readonly RoundOwner[],
  open: (() => void) | null,
) {
  const records = useRoundRecords();
  const { navigation } = useScorecardDeps();
  const self = owners.find((owner) => owner.user_id === records.user());
  useEffect(() => {
    const mark = new URLSearchParams(window.location.search).get(
      ROUND_ASSIGN_PARAM,
    );
    if (!self || mark !== ROUND_ASSIGN_VALUE) return;
    if (self.shooter_number === null) open?.();
    navigation.rewrite(roundPath(roundId));
  }, [self, roundId, navigation, open]);
}

// 本文のスクロール領域。縦の列の中で、完了の帯・テンキーはこの外に置き、この領域がその間の高さで内部スクロールする。領域の矩形が、行が見える範囲そのものになる。
function ScrollArea({
  keypad,
  children,
}: {
  keypad: KeypadLayout;
  children: ReactNode;
}) {
  return (
    <main
      ref={keypad.observeContainer}
      data-follow-container
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col">
        {children}
      </div>
    </main>
  );
}

// ヘッダーの操作。分析では分析条件の開閉(距離があるとき)、記録ではプリセットとして保存(近射では出さない)と、(読むだけでなければ)招待とラウンドのメニュー。
function ScorecardActions({
  roundId,
  state,
  targetFaces,
  onShooters,
  analysisFilter,
}: ScorecardProps & {
  onShooters: () => void;
  // 分析を表示している間の、分析条件の領域の開閉。
  analysisFilter:
    | false
    | { panelId: string; open: boolean; onToggle: () => void };
}) {
  const t = useTranslations("rounds");
  const records = useRoundRecords();
  const { navigation } = useScorecardDeps();
  const origin = useRoundOrigin();
  const target = state.mode === "target";
  return (
    <>
      {analysisFilter && state.distances.length > 0 && (
        <FilterToggle
          label={t("analysisFilterTitle")}
          {...analysisFilter}
          testId="analysis-filter-toggle"
        />
      )}
      {!analysisFilter && target && (
        <SavePresetDialog
          roundName={state.roundConfig.name}
          format={state.roundConfig.format}
          bowType={state.roundConfig.bowType}
          distances={state.distances}
          targetFaces={targetFaces}
        />
      )}
      {!state.readOnly && (
        <>
          <RoundInviteButton roundId={roundId} invite={state.invite} />
          <RoundMenu
            roundId={roundId}
            onShooters={target ? onShooters : null}
            shared={state.owners.length > 1}
            // 外れたら、記録を複製したときは複製先の詳細へ、しないときは遷移元へ置き換えて移る。
            // 外れたラウンドには残れないので、ここに居る間は、待つ移動が途中でやめられても必ず移る。既に別の画面へ移っていれば、移さない。
            onLeft={async (newRoundId) => {
              const target = newRoundId
                ? roundPath(newRoundId, origin)
                : origin;
              let moved = false;
              while (!moved && window.location.pathname === roundPath(roundId))
                moved = await navigation.replace(target);
            }}
            // 削除は保存と送信の完了を待たず、遷移元へ置き換えて移る。
            onDelete={() => {
              records.remove(roundId);
              void navigation.replace(origin);
            }}
          />
        </>
      )}
    </>
  );
}

// 距離の編集のダイアログの開閉と、距離の追加・保存・削除。編集を開く距離は1つだけ。
function useDistanceEditing(roundId: string, input: ShotInput) {
  const records = useRoundRecords();
  const [editingId, setEditingId] = useState<string | null>(null);
  return {
    editingId,
    open: setEditingId,
    close: () => setEditingId(null),
    // 足した距離はすぐ編集できるよう、編集のダイアログを開く。
    add: () => setEditingId(records.addDistance(roundId).distanceId),
    // 開いたときの値との差だけを渡す。構成(的・エンド数・射数)を変えると、その距離の書き込みを戻す・進むの列から捨てる。
    // 指しているマスが新しい構成で範囲の外になると、入力の状態が外す。
    save: (origin: Distance, saved: Distance) => {
      setEditingId(null);
      const changes = distanceChangesOf(origin, saved);
      if (!changes) return;
      records.changeDistance(roundId, saved.id, changes);
      if (changes.config) input.discardDistance(saved.id);
    },
    remove: (distanceId: string) => {
      setEditingId(null);
      records.removeDistance(roundId, distanceId);
      input.discardDistance(distanceId);
    },
  };
}

// ラウンドの設定、合計、距離ごとのカード、距離を足すボタン。近射は、合計と距離の代わりに射数のカウンターを置く。
function ScorecardBody({
  roundId,
  state,
  targetFaces,
  inProgress,
  input,
}: ScorecardProps & { inProgress: boolean; input: ShotInput }) {
  const t = useTranslations("rounds");
  const records = useRoundRecords();
  const editing = useDistanceEditing(roundId, input);
  const { roundConfig, distances, shots, readOnly } = state;
  // 記録済みのマスに射手の番号を添えるのは、ラウンド全体の矢の射手が2種類以上のときである。
  const showShooterNumber =
    new Set(shots.map((s) => s.shooter_number)).size >= 2;
  const editingIndex = distances.findIndex((d) => d.id === editing.editingId);
  const editingDistance = distances[editingIndex];
  const configPanel = (
    <RoundConfigPanel
      config={roundConfig}
      readOnly={readOnly}
      // 近射は開いてすぐカウンターを使えるよう、最初から開かない。
      defaultExpanded={
        state.mode === "target" && state.distances.length === 0 && inProgress
      }
      hasUnmarkedDistances={distances.some((d) => !d.is_marked)}
      onSave={(changes) => records.changeConfig(roundId, changes)}
    />
  );
  if (state.mode === "blank_bale") {
    return (
      <div className="flex flex-1 flex-col gap-6 px-8 pt-4 pb-8">
        {configPanel}
        <BlankBaleCounter
          arrowCount={state.arrowCount ?? 0}
          readOnly={readOnly}
          onChange={(arrowCount) =>
            records.changeConfig(roundId, { arrowCount })
          }
        />
      </div>
    );
  }
  return (
    <div className="flex flex-1 flex-col gap-6 px-8 pt-4 pb-8">
      {configPanel}
      <RoundSummaryBar
        summary={summarizeRound(distances, targetFaces, shots)}
      />
      <div className="flex flex-col gap-4">
        {distances.map((d, index) => (
          <DistanceCard
            key={d.id}
            distance={d}
            displayNumber={index + 1}
            shots={shots}
            targetFaces={targetFaces}
            roundFormat={roundConfig.format}
            readOnly={readOnly}
            showShooterNumber={showShooterNumber}
            pointer={input.input.pointer}
            onOpenEditing={() => editing.open(d.id)}
            onSelectCell={input.selectCell}
            onCommitTotal={(total) =>
              records.changeDistance(roundId, d.id, { total })
            }
            onChangeMode={(mode) => {
              records.changeDistance(roundId, d.id, { mode });
              // 矢を消す切り替えがあるので、その距離の書き込みを戻す・進むの列から捨てる。
              input.discardDistance(d.id);
            }}
          />
        ))}
        {editingDistance && (
          <DistanceDialog
            key={editingDistance.id}
            distance={editingDistance}
            displayNumber={editingIndex + 1}
            shots={shots.filter((s) => s.distance_id === editingDistance.id)}
            targetFaces={targetFaces}
            roundFormat={roundConfig.format}
            roundBowType={roundConfig.bowType}
            onSave={editing.save}
            onDelete={() => editing.remove(editingDistance.id)}
            onClose={editing.close}
          />
        )}
        {!readOnly && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            data-testid="add-distance-button"
            onClick={editing.add}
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

// 合計の帯。設定のカードと継ぎ目なく見せ(-mt-6で親の間隔を打ち消す)、DOMでは本文の列の直接の子にして、本文のスクロールの間ずっと張り付く。上端は継ぎ目なので、影を下と左右にだけ残す。
function RoundSummaryBar({ summary }: { summary: ScoreSummary }) {
  const t = useTranslations("rounds");
  const valueClassName = "break-keep font-heading font-semibold text-lg";
  return (
    <div
      data-testid="round-summary"
      data-sticky-inset
      className="-mt-6 sticky top-0 z-20 grid grid-cols-3 items-start justify-items-center gap-2 rounded-b-xl border bg-card px-3 py-2 shadow-sm [clip-path:inset(0_-8px_-8px_-8px)]"
    >
      <Stat label={t("scoreAverage")}>
        <span className={valueClassName}>{formatAverage(summary.average)}</span>
      </Stat>
      <Stat label={t("roundTotal")}>
        <span className={valueClassName}>{summary.total}</span>
      </Stat>
      <div>
        {summary.topScores && (
          <div
            data-testid="round-top-scores"
            className="flex flex-wrap justify-center gap-x-4"
          >
            <TopScores
              summary={summary.topScores}
              valueClassName={valueClassName}
            />
          </div>
        )}
      </div>
    </div>
  );
}

// 入力中のラウンドの最下部に出す、入力を完了にする帯。完了のラウンドでは出さない。確認の種類があるときは、確認してから完了にする。
// 完了にして一覧へ移る。移った後も保存と送信は続く。
function CompleteRoundBar({
  roundId,
  state,
}: {
  roundId: string;
  state: RoundState;
}) {
  const t = useTranslations("rounds");
  const records = useRoundRecords();
  const { navigation } = useScorecardDeps();
  const [confirming, setConfirming] = useState(false);
  if (state.status === "completed") return null;
  const confirmation = completionConfirmation(
    state.mode,
    state.distances,
    state.shots,
  );
  const complete = () => {
    records.complete(roundId);
    void navigation.go(ROUNDS_PATH);
  };
  return (
    <div className="border-t bg-card">
      <div className="mx-auto max-w-xl px-8 py-3">
        <Button
          type="button"
          size="lg"
          className="w-full"
          data-testid="complete-round-button"
          onClick={() => {
            if (confirmation !== null) setConfirming(true);
            else complete();
          }}
        >
          {t("completeRound")}
        </Button>
      </div>
      {confirmation !== null && (
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          description={t(`completionConfirmation.${confirmation}`)}
          confirmLabel={t("completeRoundConfirm")}
          confirmVariant="default"
          onConfirm={complete}
        />
      )}
    </div>
  );
}

// 読むだけで開いたラウンドの、所有者の名前(加わった順)。完了の帯とテンキーの代わりに、左下に出す。
function ReadOnlyOwners({ owners }: { owners: readonly RoundOwner[] }) {
  const t = useTranslations("rounds");
  const names = owners.flatMap((owner) => (owner.name ? [owner.name] : []));
  if (names.length === 0) return null;
  return (
    <div className="shrink-0 border-t">
      <p className="mx-auto w-full max-w-xl px-8 py-3 text-muted-foreground text-sm">
        {names.join(t("historyOwnerSeparator"))}
      </p>
    </div>
  );
}
