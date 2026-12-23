// 点数カードの項目の、テストの値。
import type { DistanceListItem, RoundListItem } from "./card-items";

// ラウンド単位の1件。既定は屋外・リカーブの練習で、天気と風は未設定、距離が1つ、自分だけが所有者(削除できる)。
export function roundListItem(
  overrides: Partial<RoundListItem> = {},
): RoundListItem {
  const total = overrides.total ?? 0;
  return {
    id: "round-1",
    name: "午前練習",
    roundDate: "2026-09-15",
    format: "outdoor",
    bowType: "recurve",
    category: "practice",
    weather: null,
    wind: null,
    mode: "target",
    arrowCount: null,
    total,
    distances: [{ distance: 70, isMarked: true, total }],
    owned: true,
    deletable: overrides.owned ?? true,
    ownerNames: [],
    ...overrides,
  };
}

// 距離単位の1件。既定は屋外・リカーブの練習の50mで、天気と風は未設定。
export function distanceListItem(
  overrides: Partial<DistanceListItem> = {},
): DistanceListItem {
  return {
    id: "d-1",
    roundId: "round-1",
    name: "午前練習",
    roundDate: "2026-09-15",
    format: "outdoor",
    bowType: "recurve",
    category: "practice",
    weather: null,
    wind: null,
    distance: 50,
    isMarked: true,
    total: 300,
    ownerNames: [],
    ...overrides,
  };
}
