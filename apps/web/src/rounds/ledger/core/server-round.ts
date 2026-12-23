import type { Tables } from "@/database-types";
import type {
  CategoryOption,
  DistanceMode,
  DistanceRow,
  RoundMode,
  RoundOwner,
  RoundStatus,
  Shot,
  WeatherOption,
  WindOption,
} from "../../rules";
import type { RoundBase } from "./record";

// サーバーから取得した、1つのラウンドの行。取り消した矢と無効にした距離の行は含まない。
// 列の型は生成型から導く。`status`・`mode`・`category`・`weather`・`wind`だけ、生成型が`string`のため状態・種類・入力方式・区分・天気・風の型で絞る。
type ServerShot = Pick<
  Tables<"shots">,
  | "distance_id"
  | "end_number"
  | "shooter_number"
  | "score_str"
  | "score_int"
  | "shot_number"
  | "x"
  | "y"
>;
type ServerDistance = Pick<
  Tables<"distances">,
  | "id"
  | "position_key"
  | "distance"
  | "total_ends"
  | "arrows_per_end"
  | "target_face_id"
  | "is_marked"
  | "total"
> & { mode: DistanceMode; shots: ServerShot[] };
type ServerOwner = Pick<
  Tables<"round_owners">,
  "user_id" | "shooter_number" | "created_at"
> & { users: { name: string | null } | null };
export type ServerRound = Pick<
  Tables<"rounds">,
  "id" | "name" | "date" | "format" | "bow_type" | "arrow_count"
> & {
  category: CategoryOption;
  weather: WeatherOption | null;
  wind: WindOption | null;
  status: RoundStatus;
  mode: RoundMode;
  owners: ServerOwner[];
  // 所有者だけが読める、有効な招待コード。無ければnull。
  invite: Pick<Tables<"round_invites">, "code" | "expires_at"> | null;
  distances: ServerDistance[];
};

// 所有者を、加わった順(同時は利用者ID順)に並べる。サーバーの表示の順と同じにする。
function ownersInJoinOrder(owners: readonly ServerOwner[]): RoundOwner[] {
  return [...owners]
    .sort(
      (a, b) =>
        a.created_at.localeCompare(b.created_at) ||
        a.user_id.localeCompare(b.user_id),
    )
    .map(({ user_id, shooter_number, users }) => ({
      user_id,
      shooter_number,
      name: users?.name ?? null,
    }));
}

// 取得した行から、端末に持つ写しを作る。`userId`(取得に使ったセッションの利用者)が所有者でなければ、読むだけにする。
export function baseOfServerRound(
  round: ServerRound,
  userId: string,
): RoundBase {
  const owners = ownersInJoinOrder(round.owners);
  const distances: DistanceRow[] = round.distances.map(
    ({ shots: _shots, ...distance }) => ({ ...distance, disabled: false }),
  );
  const shots: Shot[] = round.distances.flatMap((row) => row.shots);
  return {
    tables: {
      round: {
        config: {
          name: round.name,
          roundDate: round.date,
          category: round.category,
          format: round.format,
          bowType: round.bow_type,
          weather: round.weather,
          wind: round.wind,
        },
        status: round.status,
        mode: round.mode,
        arrowCount: round.arrow_count,
        disabled: false,
        readOnly: !owners.some((owner) => owner.user_id === userId),
      },
      owners,
      invite: round.invite && {
        code: round.invite.code,
        expiresAt: round.invite.expires_at,
      },
      distances,
      shots,
    },
  };
}
