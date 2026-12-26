"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useSavedUserName } from "@/profile";
import type { PeopleTeam } from "@/teams";
import {
  FieldError,
  NullableSelect,
  Popover,
  PopoverListContent,
  PopoverTrigger,
} from "@/ui";
import { memberIdsOf, toggleOwner } from "./owners";

function CheckRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="flex min-w-0 items-center gap-2 px-2 py-1.5 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="size-4 shrink-0 accent-primary"
      />
      <span className="truncate">{label}</span>
    </label>
  );
}

// チェックリスト。先頭の「全員」、区切り線、チームのメンバーを、1つの一覧として並べる。チェックを押すたびに選択を反映する。付け外しは自由で、0人も選べる。「全員」は、全員が選ばれていれば全解除、そうでなければ全選択。
function OwnerChecklist({
  team,
  selected,
  onChange,
}: {
  team: PeopleTeam;
  selected: string[];
  onChange: (ownerIds: string[]) => void;
}) {
  const t = useTranslations("rounds");
  const all = memberIdsOf(team);
  const allSelected = all.every((id) => selected.includes(id));
  return (
    <div className="flex flex-col">
      <CheckRow
        label={t("historyFilterOwnersAll")}
        checked={allSelected}
        onChange={() => onChange(allSelected ? [] : all)}
      />
      <hr className="my-1" />
      {team.members.map((member) => (
        <CheckRow
          key={member.id}
          label={member.name}
          checked={selected.includes(member.id)}
          onChange={() => onChange(toggleOwner(selected, member.id))}
        />
      ))}
    </div>
  );
}

const TRIGGER_CLASS =
  "flex h-8 w-full min-w-0 items-center justify-between gap-1 rounded-lg border border-input bg-transparent px-2 py-1 text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-50 md:text-sm";

// 「ユーザー」欄。チームが指定なしのときは自分のユーザー名(端末の控えが無いか、決めていなければ「自分」)を出して操作できない。チームを選んだときは「N人選択中」で、押すとチェックリストを開く。チームを選んでいて、メンバーがまだ分からない間(`team`がnull)は、人数だけを出して操作できない。
function HistoryUserField({
  self,
  team,
  ownerIds,
  error,
  onChange,
}: {
  // チームが指定なしで、自分だけを対象にしているか。
  self: boolean;
  team: PeopleTeam | null;
  ownerIds: string[];
  error: boolean;
  onChange: (ownerIds: string[]) => void;
}) {
  const t = useTranslations("rounds");
  const userName = useSavedUserName();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <FieldError
        errorId={errorId}
        error={error ? t("historyFilterOwnersError") : undefined}
      >
        {(aria) => (
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-muted-foreground text-xs">
              {t("historyFilterUser")}
            </span>
            <PopoverTrigger
              disabled={team === null}
              data-testid="history-filter-owners"
              className={TRIGGER_CLASS}
              {...aria}
            >
              <span className="truncate">
                {self
                  ? (userName ?? t("selfName"))
                  : ownerIds.length === team?.members.length
                    ? t("historyFilterOwnersAll")
                    : t("historyFilterOwnersCount", {
                        count: String(ownerIds.length),
                      })}
              </span>
              <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
            </PopoverTrigger>
          </div>
        )}
      </FieldError>
      {team !== null && (
        <PopoverListContent>
          <OwnerChecklist team={team} selected={ownerIds} onChange={onChange} />
        </PopoverListContent>
      )}
    </Popover>
  );
}

// 点数一覧の「チーム」「ユーザー」の欄。チームは指定なしと所属するチームの1つだけを選べる。
// チームの一覧がまだ無い間は、選べるのが指定なしだけで、条件のチームは名前が分からないので空にする。適用中と下書きの条件は変えない。
export function HistoryOwnerFields({
  teams,
  teamId,
  ownerIds,
  error,
  onChange,
}: {
  teams: PeopleTeam[] | null;
  teamId: string | null;
  ownerIds: string[];
  error: boolean;
  onChange: (change: { teamId: string | null; ownerIds: string[] }) => void;
}) {
  const t = useTranslations("rounds");
  const options = teams ?? [];
  const team = options.find((candidate) => candidate.id === teamId) ?? null;
  // 一覧に無いチーム(抜けたチーム)の条件は、指定なしとして示す。
  const shownTeamId = teams === null ? teamId : (team?.id ?? null);
  return (
    <div
      className="grid grid-cols-2 gap-2"
      data-testid="history-filter-owner-fields"
    >
      <NullableSelect
        noneLabel={t("historyFilterNone")}
        label={t("historyFilterTeam")}
        options={options.map((candidate) => ({
          value: candidate.id,
          label: candidate.name,
        }))}
        value={shownTeamId}
        onChange={(id) => {
          const next = options.find((candidate) => candidate.id === id);
          onChange({
            teamId: next?.id ?? null,
            ownerIds: next ? memberIdsOf(next) : [],
          });
        }}
        testId="history-filter-team"
      />
      <HistoryUserField
        self={shownTeamId === null}
        team={team}
        ownerIds={ownerIds}
        error={error}
        onChange={(ids) => onChange({ teamId: shownTeamId, ownerIds: ids })}
      />
    </div>
  );
}
