import { cn, ROW_SEPARATOR_CLASS, Skeleton } from "@/ui";

const ROWS = [0, 1, 2];

// ユーザー名の値の場所。読み込み後の編集の行と同じ高さにする。
export function UserNameSkeleton() {
  return (
    <div role="status" aria-busy="true" className="flex h-8 items-center px-3">
      <Skeleton className="h-4 w-36" />
    </div>
  );
}

// 所属するチームの行の場所。
export function TeamRowsSkeleton() {
  return (
    <div role="status" aria-busy="true">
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

// メンバー数の場所。見出しの横に置く。
export function MemberCountSkeleton() {
  return <Skeleton className="h-4 w-8" />;
}

// メンバーの行の場所。読み込み後の一覧と同じ上下の線を持つ。
export function MemberRowsSkeleton() {
  return (
    <ul role="status" aria-busy="true" className="divide-y border-y">
      {ROWS.map((row) => (
        <li key={row} className="flex h-12 items-center px-3">
          <Skeleton className="h-4 w-36" />
        </li>
      ))}
    </ul>
  );
}

// ヘッダーのチーム名の場所。
export function TeamTitleSkeleton() {
  return <Skeleton className="my-0.5 h-4 w-24" />;
}
