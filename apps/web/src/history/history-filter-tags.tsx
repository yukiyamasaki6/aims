import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useOptionLabels } from "@/rounds";
import type { PeopleTeam } from "@/teams";
import type { HistoryInput, HistorySortDirection } from "./input";
import {
  type HistoryTagKind,
  historyInputWithout,
  historyTagKindsOf,
} from "./tags";

// チームのタグの文字。チーム名だけにし、チームの一覧をまだ読めていない間は「チーム」にする。
function useTeamText(teams: PeopleTeam[] | null) {
  const t = useTranslations("rounds");
  return (teamId: string | null) => {
    const team = teams?.find((candidate) => candidate.id === teamId);
    return team ? team.name : t("historyFilterTeam");
  };
}

// タグの文字。期間は両端をそのまま出し、指定のない側は空にする。タグは既定でない種類だけに出すため、得点順・種別・弓種・区分・天気・風の値はnullでない。
function useTagText(
  input: HistoryInput,
  teams: PeopleTeam[] | null,
): (kind: HistoryTagKind) => string {
  const t = useTranslations("rounds");
  const { formatLabel, bowTypeLabel, categoryLabel, weatherLabel, windLabel } =
    useOptionLabels();
  const teamText = useTeamText(teams);
  const { teamId, dateFrom, dateTo, dateDirection, scoreDirection } = input;
  const texts: Record<HistoryTagKind, () => string> = {
    unit: () => t("historyTagUnit"),
    owners: () => teamText(teamId),
    dates: () =>
      t("historyTagRange", { from: dateFrom ?? "", to: dateTo ?? "" }),
    dateDirection: () => t(`historyDateDirection.${dateDirection}`),
    scoreDirection: () =>
      t(`historyScoreDirection.${scoreDirection as HistorySortDirection}`),
    category: () => categoryLabel(input.category as string),
    format: () => formatLabel(input.format as string),
    bowType: () => bowTypeLabel(input.bowType as string),
    weather: () => weatherLabel(input.weather as string),
    wind: () => windLabel(input.wind as string),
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
        aria-label={t("historyTagRemove")}
        onClick={onRemove}
        className="flex h-full w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

// 一覧の表示領域の最上部に並べる、適用中の条件のタグ。「×」を押すと、その条件を外した入力値を確定する。既定の条件だけのときは何も出さない。
export function HistoryFilterTags({
  input,
  teams,
  applyInput,
}: {
  input: HistoryInput;
  teams: PeopleTeam[] | null;
  applyInput: (input: HistoryInput) => void;
}) {
  const textOf = useTagText(input, teams);
  const kinds = historyTagKindsOf(input);
  if (kinds.length === 0) return null;
  return (
    <div className="flex shrink-0 flex-wrap gap-2 p-2">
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
