import { useTranslations } from "next-intl";
import { ScreenFrame } from "@/components/screen-frame";
import { SectionHeading } from "@/components/section-heading";
import { Skeleton } from "@/components/ui/skeleton";
import { NEW_TEAM_PATH, TEAMS_PATH } from "@/routes";
import {
  BackToTeams,
  TeamBody,
  TeamCenteredBody,
  TeamLoading,
} from "./team-load-state";

const ROWS = [0, 1, 2];

function HeadingBar() {
  return (
    <SectionHeading>
      <Skeleton className="h-4 w-24" />
    </SectionHeading>
  );
}

// チームの一覧の行。見出しの下に、チームの行3つ。
export function TeamsListSkeleton() {
  return (
    <div className="border-t">
      {ROWS.map((row) => (
        <div
          key={row}
          data-testid="team-skeleton-row"
          className="flex h-12 items-center border-b px-3"
        >
          <Skeleton className="h-4 w-36" />
        </div>
      ))}
    </div>
  );
}

// チームの詳細。全員に出るメンバーの区画と、チーム管理の区画(見出しの棒と「脱退」の行の枠1つ)。
export function TeamDetailSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <section>
        <HeadingBar />
        <div className="divide-y border-y">
          {ROWS.map((row) => (
            <div
              key={row}
              data-testid="member-skeleton-row"
              className="flex h-12 items-center justify-between px-3"
            >
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-4 w-12" />
            </div>
          ))}
        </div>
      </section>
      <section>
        <HeadingBar />
        <div
          data-testid="team-actions-skeleton-row"
          className="flex h-11 items-center px-3"
        >
          <Skeleton className="h-4 w-16" />
        </div>
      </section>
    </div>
  );
}

// チームの一覧の全体。ユーザー名の区画と、一覧の区画。
function TeamsScreenSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <section>
        <HeadingBar />
        <div data-testid="user-name-skeleton" className="flex h-8 items-center">
          <Skeleton className="h-4 w-32" />
        </div>
      </section>
      <section>
        <HeadingBar />
        <TeamsListSkeleton />
      </section>
    </div>
  );
}

function AddSectionSkeleton() {
  return (
    <div
      data-testid="team-add-skeleton-section"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col gap-1">
        <div className="flex h-4 items-center">
          <Skeleton className="h-3 w-16" />
        </div>
        <Skeleton className="h-8 w-full rounded-lg" />
      </div>
      <Skeleton className="h-8 w-full rounded-lg" />
    </div>
  );
}

// チームの追加。加入の区画と、線の下の作成の区画。
function TeamAddSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <AddSectionSkeleton />
      <div className="border-t pt-6">
        <AddSectionSkeleton />
      </div>
    </div>
  );
}

// ユーザー名の確認の読み込み中。開こうとした経路の画面のヘッダーとスケルトンを出す。
export function TeamRouteSkeleton({ pathname }: { pathname: string }) {
  const t = useTranslations("teams");
  if (pathname === TEAMS_PATH) {
    return (
      <ScreenFrame title={t("title")}>
        <TeamBody className="pb-24">
          <TeamLoading>
            <TeamsScreenSkeleton />
          </TeamLoading>
        </TeamBody>
      </ScreenFrame>
    );
  }
  if (pathname === NEW_TEAM_PATH) {
    return (
      <ScreenFrame leading={<BackToTeams />} title={t("addTeam")}>
        <TeamCenteredBody>
          <TeamLoading>
            <TeamAddSkeleton />
          </TeamLoading>
        </TeamCenteredBody>
      </ScreenFrame>
    );
  }
  return (
    <ScreenFrame leading={<BackToTeams />}>
      <TeamBody>
        <TeamLoading>
          <TeamDetailSkeleton />
        </TeamLoading>
      </TeamBody>
    </ScreenFrame>
  );
}
