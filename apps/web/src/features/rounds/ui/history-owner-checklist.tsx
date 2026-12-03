import { Popover } from "@base-ui/react/popover";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { FieldError } from "@/components/field-error";
import {
  type HistoryPeople,
  type HistoryTeam,
  memberIdsOf,
  toggleOwner,
} from "../domain/history-people";
import { NullableSelect } from "./history-nullable-select";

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
  team: HistoryTeam;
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

// 「ユーザー」欄。チームが指定なしのときは自分のユーザー名を出して操作できない。チームを選んだときは「N人選択中」で、押すとチェックリストを開く。
function HistoryUserField({
  team,
  selfName,
  ownerIds,
  error,
  onChange,
}: {
  team: HistoryTeam | null;
  selfName: string;
  ownerIds: string[];
  error: boolean;
  onChange: (ownerIds: string[]) => void;
}) {
  const t = useTranslations("rounds");
  const errorId = useId();
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <FieldError
        errorId={errorId}
        error={error ? t("historyFilterOwnersError") : undefined}
      >
        {(aria) => (
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-muted-foreground text-xs">
              {t("historyFilterUser")}
            </span>
            <Popover.Trigger
              disabled={team === null}
              data-testid="history-filter-owners"
              className={TRIGGER_CLASS}
              {...aria}
            >
              <span className="truncate">
                {team === null
                  ? selfName
                  : ownerIds.length === team.members.length
                    ? t("historyFilterOwnersAll")
                    : t("historyFilterOwnersCount", {
                        count: String(ownerIds.length),
                      })}
              </span>
              <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
            </Popover.Trigger>
          </div>
        )}
      </FieldError>
      {team !== null && (
        <Popover.Portal>
          <Popover.Positioner sideOffset={4} className="z-[60]">
            <Popover.Popup className="max-h-(--available-height) min-w-(--anchor-width) overflow-y-auto rounded-lg border bg-card p-1 text-card-foreground shadow-md outline-none">
              <OwnerChecklist
                team={team}
                selected={ownerIds}
                onChange={onChange}
              />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      )}
    </Popover.Root>
  );
}

// 点数一覧の「チーム」「ユーザー」の欄。チームは指定なしと所属するチームの1つだけを選べる。選択肢を取得し終えていて、自分のユーザー名が設定されているときだけ、2つの欄を出す(名前を決めていない利用者はチームに所属できない)。
export function HistoryOwnerFields({
  people,
  teamId,
  ownerIds,
  error,
  onChange,
}: {
  people: HistoryPeople | null;
  teamId: string | null;
  ownerIds: string[];
  error: boolean;
  onChange: (change: { teamId: string | null; ownerIds: string[] }) => void;
}) {
  const t = useTranslations("rounds");
  if (people === null || people.selfName === null) return null;
  const team = people.teams.find((candidate) => candidate.id === teamId);
  return (
    <div
      className="grid grid-cols-2 gap-2"
      data-testid="history-filter-owner-fields"
    >
      <NullableSelect
        label={t("historyFilterTeam")}
        options={people.teams.map((candidate) => ({
          value: candidate.id,
          label: candidate.name,
        }))}
        value={team?.id ?? null}
        onChange={(id) => {
          const next = people.teams.find((candidate) => candidate.id === id);
          onChange({
            teamId: next?.id ?? null,
            ownerIds: next ? memberIdsOf(next) : [],
          });
        }}
        testId="history-filter-team"
      />
      <HistoryUserField
        key={team?.id ?? "none"}
        team={team ?? null}
        selfName={people.selfName}
        ownerIds={ownerIds}
        error={error}
        onChange={(ids) =>
          onChange({ teamId: team?.id ?? null, ownerIds: ids })
        }
      />
    </div>
  );
}
