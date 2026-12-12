import { cn, ROW_SEPARATOR_CLASS, SectionHeading, Skeleton } from "@/ui";

const ROWS = [0, 1, 2];

function HeadingBar() {
  return (
    <SectionHeading>
      <div className="flex h-6 items-center">
        <Skeleton className="h-4 w-24" />
      </div>
    </SectionHeading>
  );
}

// チームの一覧の行。見出しの下に、チームの行3つ。
function TeamsListSkeleton() {
  return (
    <div>
      {ROWS.map((row) => (
        <div
          key={row}
          className={cn("flex h-[45px] items-center px-3", ROW_SEPARATOR_CLASS)}
        >
          <Skeleton className="h-4 w-36" />
        </div>
      ))}
    </div>
  );
}

// チームの詳細の画面の本文全体。全員に出るメンバーの区画と、チーム管理の区画(見出しの棒と「脱退」の行の枠1つ)。
export function TeamDetailSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <section>
        <HeadingBar />
        {/* 上下の1pxは、読み込み後の一覧の上下の線の分。 */}
        <div className="py-px">
          {ROWS.map((row) => (
            <div
              key={row}
              className={cn("flex h-12 items-center px-3", ROW_SEPARATOR_CLASS)}
            >
              <Skeleton className="h-4 w-36" />
            </div>
          ))}
        </div>
      </section>
      <section>
        <HeadingBar />
        <div className="flex h-[45px] items-center px-3">
          <Skeleton className="h-4 w-36" />
        </div>
      </section>
    </div>
  );
}

// チームの一覧の画面の本文全体。ユーザー名の区画と、一覧の区画。
export function TeamsScreenSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <section>
        <HeadingBar />
        <div className="flex h-8 items-center px-3">
          <Skeleton className="h-4 w-36" />
        </div>
      </section>
      <section>
        <HeadingBar />
        <TeamsListSkeleton />
      </section>
    </div>
  );
}
