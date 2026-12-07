import { baseOfServerRound, type ServerRound } from "./round-tables";

const shot = (
  shotNumber: number,
  shooterNumber: number,
  revision: number,
  disabledAt: string | null = null,
) => ({
  distance_id: "d-1",
  end_number: 1,
  shot_number: shotNumber,
  shooter_number: shooterNumber,
  score_str: "9",
  score_int: 9,
  revision,
  disabled_at: disabledAt,
});

function serverRound(
  owners: ServerRound["owners"],
  shots: ServerRound["distances"][number]["shots"],
): ServerRound {
  return {
    id: "round-1",
    name: "午前練習",
    date: "2026-09-15",
    format: "outdoor",
    bow_type: "recurve",
    status: "completed",
    revision: 1,
    owners,
    distances: [
      {
        id: "d-1",
        position_key: "a",
        distance: 70,
        total_ends: 12,
        arrows_per_end: 3,
        target_face_id: "face-1",
        is_marked: true,
        revision: 1,
        disabled_at: null,
        shots,
      },
    ],
  };
}

const owner = (userId: string, shooterNumber: number | null) => ({
  user_id: userId,
  shooter_number: shooterNumber,
  created_at: "2026-09-15T00:00:00+00:00",
  users: null,
});

// 書き戻しの前。所有者のuser-2は射手の番号2を持ち、矢2がある。
export const baseBeforeWriteback = () =>
  baseOfServerRound(
    serverRound(
      [owner("user-1", 1), owner("user-2", 2)],
      [shot(1, 1, 1), shot(2, 2, 1)],
    ),
    "user-1",
  );

// user-2の番号が正に無い範囲を書き戻した後(recovery/procedures/04_repair.md の5の規則)。所有者は残って番号が外れ、矢は版が進んで論理削除になる。
export const baseAfterWriteback = () =>
  baseOfServerRound(
    serverRound(
      [owner("user-1", 1), owner("user-2", null)],
      [shot(1, 1, 1), shot(2, 2, 2, "2026-12-01T00:00:00+00:00")],
    ),
    "user-1",
  );
