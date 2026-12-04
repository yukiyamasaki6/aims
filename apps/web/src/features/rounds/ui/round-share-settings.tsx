import { ArrowLeft, Check } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Ref } from "react";
import { Button } from "@/components/ui/button";
import { DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import type { HistoryPeople } from "../domain/history-people";
import {
  type ShareState,
  shareListOf,
  shareStateOf,
} from "../domain/round-members";
import type { RoundOwner } from "../domain/scorecard-types";
import { FetchState } from "./fetch-state";
import { NullableSelect } from "./nullable-select";
import type { RoundMembersModel } from "./use-round-members";

type TeamChoice = {
  // 選んだチーム。nullは指定なし、undefinedは選んでいない。
  teamId: string | null | undefined;
  onTeamChange: (teamId: string | null) => void;
};

// 共有設定の画面。チームのメンバーの一覧から、ラウンドを共有し、共有を取り消す。一覧の元になるチームのメンバーは、ダイアログを開いたときに通信して取得する。
export function ShareSettings({
  model,
  owners,
  backRef,
  onBack,
  ...choice
}: TeamChoice & {
  model: RoundMembersModel;
  owners: RoundOwner[];
  backRef: Ref<HTMLButtonElement>;
  onBack: () => void;
}) {
  const t = useTranslations("rounds");
  const { view, retry } = model;
  return (
    <>
      <div className="flex h-8 shrink-0 items-center gap-1">
        <Button
          ref={backRef}
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("membersBack")}
          data-testid="round-members-back"
          onClick={onBack}
        >
          <ArrowLeft aria-hidden="true" />
        </Button>
        <DialogTitle className="font-semibold">
          {t("membersShareTitle")}
        </DialogTitle>
      </div>
      {view.status === "ok" ? (
        <TeamMembers
          {...choice}
          people={view.data.people}
          model={model}
          owners={owners}
        />
      ) : (
        <FetchState
          view={view}
          onRetry={retry}
          loading={<Skeleton className="h-8 shrink-0 rounded-lg" />}
        />
      )}
    </>
  );
}

// 説明、チームの選択欄と、メンバーの一覧。まとめて1つの領域でスクロールする。チームを選べばそのチームの、指定なしなら所属する全チームのメンバーを並べる。所属するチームが1つなら、最初から選んでおく。
function TeamMembers({
  people,
  model,
  owners,
  teamId,
  onTeamChange,
}: TeamChoice & {
  people: HistoryPeople;
  model: RoundMembersModel;
  owners: RoundOwner[];
}) {
  const t = useTranslations("rounds");
  const { teams } = people;
  const { teamId: chosen, members } = shareListOf(people, teamId);
  const disabled = model.pending !== null;
  return (
    // 選択欄の読み上げ専用の見出し(位置の指定を持つ)が領域の外に広がらないように、位置の基準にする。フォーカスの輪が切れないように、切り取る範囲を左右に4px広げる。
    <div className="relative -mx-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1">
      {/* 説明は1行が1項目で、折り返した行は行頭の「・」の幅だけ下げる。 */}
      <div className="shrink-0 text-muted-foreground text-xs">
        {t("membersShareNote")
          .split("\n")
          .map((line) => (
            <p key={line} className="-indent-3 pl-3">
              {line}
            </p>
          ))}
      </div>
      {teams.length > 0 && (
        <NullableSelect
          label={t("historyFilterTeam")}
          labelHidden
          disabled={disabled}
          options={teams.map((c) => ({ value: c.id, label: c.name }))}
          value={chosen}
          onChange={onTeamChange}
          testId="round-share-team"
          className="shrink-0"
        />
      )}
      {members.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("membersNoCandidates")}
        </p>
      ) : (
        <ul
          aria-label={t("membersShareList")}
          data-testid="member-list"
          className="shrink-0"
        >
          {/* 行の左右の余白をそろえ、名前と右端の状態・操作をチームの選択欄の左右の端より内側に置く。 */}
          {members.map((member) => (
            <li key={member.id} className="flex h-12 items-center gap-2 px-3">
              <span className="min-w-0 flex-1 truncate text-sm">
                {member.name}
              </span>
              <ShareControl
                state={shareStateOf(member.id, owners, model.cancellableIds)}
                name={member.name}
                disabled={disabled}
                onShare={() => void model.addOwner(member.id)}
                onUnshare={() => void model.cancelAddition(member.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// 一覧の1人の右端の、状態か操作。どちらの操作も確認しない。
function ShareControl({
  state,
  name,
  disabled,
  onShare,
  onUnshare,
}: {
  state: ShareState;
  name: string;
  disabled: boolean;
  onShare: () => void;
  onUnshare: () => void;
}) {
  const t = useTranslations("rounds");
  if (state === "shared") {
    return (
      <span className="flex w-24 shrink-0 items-center justify-end gap-1 text-muted-foreground text-sm">
        <Check aria-hidden="true" className="size-4" />
        {t("membersShared")}
      </span>
    );
  }
  const cancellable = state === "cancellable";
  return (
    // 処理中もフォーカスを保つ。
    <Button
      type="button"
      variant="outline"
      focusableWhenDisabled
      disabled={disabled}
      aria-label={t(cancellable ? "membersUnshareNamed" : "membersShareNamed", {
        name,
      })}
      className="w-24 rounded-full font-semibold data-disabled:pointer-events-none data-disabled:opacity-50"
      onClick={cancellable ? onUnshare : onShare}
    >
      {t(cancellable ? "membersUnshare" : "membersShare")}
    </Button>
  );
}
