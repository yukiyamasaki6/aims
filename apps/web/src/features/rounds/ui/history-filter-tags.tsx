import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { HistoryPeople } from "../domain/history-people";
import {
  type HistoryTagKind,
  historyInputWithout,
  historyTagDatesOf,
  historyTagKindsOf,
} from "../domain/history-tags";
import {
  DEFAULT_HISTORY_CONDITION,
  type HistoryCondition,
  type HistoryInput,
} from "../domain/history-view-state";
import { useOptionLabels } from "./use-option-labels";

// チームのタグの文字。チーム名だけにし、選択肢を持っていない間は「チーム」にする。
function useTeamText(people: HistoryPeople | null) {
  const t = useTranslations("rounds");
  return (teamId: string | null) => {
    const team = people?.teams.find((candidate) => candidate.id === teamId);
    return team ? team.name : t("historyFilterTeam");
  };
}

// 期間と得点の範囲のタグの文字。指定のない側は空にする。
function useRangeText() {
  const t = useTranslations("rounds");
  const scoreText = (score: number | null) =>
    score === null ? "" : t("historyTagScore", { score: String(score) });
  return {
    dates: (condition: HistoryCondition) => {
      const dates = historyTagDatesOf(condition);
      return "day" in dates ? dates.day : t("historyTagRange", dates);
    },
    scores: ({ scoreMin, scoreMax }: HistoryCondition) =>
      t("historyTagRange", {
        from: scoreText(scoreMin),
        to: scoreText(scoreMax),
      }),
  };
}

// タグの文字。
function useTagText(
  condition: HistoryCondition,
  people: HistoryPeople | null,
): (kind: HistoryTagKind) => string {
  const t = useTranslations("rounds");
  const { formatLabel, bowTypeLabel } = useOptionLabels();
  const teamText = useTeamText(people);
  const rangeText = useRangeText();
  const { teamId, dateDirection, scoreDirection, format, bowType } = condition;
  const texts: Record<HistoryTagKind, () => string> = {
    unit: () => t("historyTagUnit"),
    owners: () => teamText(teamId),
    dates: () => rangeText.dates(condition),
    dateDirection: () => t(`historyDateDirection.${dateDirection}`),
    scores: () => rangeText.scores(condition),
    scoreDirection: () =>
      t(`historyScoreDirection.${scoreDirection ?? "desc"}`),
    format: () => formatLabel(format ?? ""),
    bowType: () => bowTypeLabel(bowType ?? ""),
    distances: () => t("historyFilterDistances"),
    distanceRow: () => t("historyFilterDistanceGroup"),
  };
  return (kind) => texts[kind]();
}

function FilterTag({ text, onRemove }: { text: string; onRemove: () => void }) {
  const t = useTranslations("rounds");
  return (
    <div className="flex h-8 min-w-0 max-w-full items-center rounded-lg border bg-card pl-2 text-card-foreground text-sm">
      <span className="truncate">{text}</span>
      <button
        type="button"
        aria-label={t("historyTagRemove", { tag: text })}
        onClick={onRemove}
        className="flex h-full w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

// 一覧の表示領域の最上部の帯に並べる、適用中の条件のタグ。「×」を押すと、その条件を外した入力値を確定する。既定の条件だけのときは何も出さない。
export function HistoryFilterTags({
  input,
  condition,
  people,
  applyInput,
}: {
  input: HistoryInput | null;
  condition: HistoryCondition | null;
  people: HistoryPeople | null;
  applyInput: (input: HistoryInput) => void;
}) {
  const textOf = useTagText(condition ?? DEFAULT_HISTORY_CONDITION, people);
  const kinds = condition === null ? [] : historyTagKindsOf(condition);
  if (input === null || kinds.length === 0) return null;
  return (
    <div className="flex shrink-0 flex-wrap gap-2 bg-muted px-4 py-2">
      {kinds.map((kind) => (
        <FilterTag
          key={kind}
          text={textOf(kind)}
          onRemove={() => applyInput(historyInputWithout(input, kind))}
        />
      ))}
    </div>
  );
}
