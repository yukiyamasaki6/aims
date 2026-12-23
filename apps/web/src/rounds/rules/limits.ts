// 値の語彙と上限。どれもサーバーが表の制約と手続きで同じ値を裁定するので、上限を変えるときはmigrationと同じ変更で直す(照合は`limits.test.ts`)。

// 選択肢は、値と並びだけを持つ。表示名は、文言の一覧が値ごとに持つ。
export const FORMAT_OPTIONS = ["outdoor", "indoor", "field"] as const;
export type FormatOption = (typeof FORMAT_OPTIONS)[number];

export const BOW_TYPE_OPTIONS = ["recurve", "compound", "barebow"] as const;
export type BowTypeOption = (typeof BOW_TYPE_OPTIONS)[number];

// 区分(練習か試合)は必ず値を持つ。天気と風は任意で、未設定はnullで表す。
export const CATEGORY_OPTIONS = ["practice", "match"] as const;
export type CategoryOption = (typeof CATEGORY_OPTIONS)[number];

export const WEATHER_OPTIONS = [
  "sunny",
  "cloudy",
  "light_rain",
  "rain",
  "snow",
] as const;
export type WeatherOption = (typeof WEATHER_OPTIONS)[number];

export const WIND_OPTIONS = ["calm", "weak", "medium", "strong"] as const;
export type WindOption = (typeof WIND_OPTIONS)[number];

// ラウンド名・プリセット名は、一覧・要約行のどちらも折り返し・省略に対応していないため、表示崩れを防ぐ目的で上限を設ける。
export const NAME_MAX_LENGTH = 50;

// 距離(m)・総エンド数・射数/エンドの実用上の上限。
export const DISTANCE_LIMITS = {
  distance: 100,
  totalEnds: 60,
  arrowsPerEnd: 12,
} as const;

// ラウンドの種類。targetは距離を持つ通常のラウンド、blank_baleは近射(距離を持たず、射数だけを記録する)。
export type RoundMode = "target" | "blank_bale";

// 距離の入力方式。shotsは素点入力、totalは小計入力。
export type DistanceMode = "shots" | "total";

// 近射の射数の上限。1つの距離で記録できる矢の最大(総エンド数60×射数/エンド12)にそろえる。
export const ARROW_COUNT_MAX = 720;

// 射手の番号は1〜4で、選択欄の候補と射手の表の行は常にこの全部である。
export const SHOOTER_NUMBERS: readonly number[] = [1, 2, 3, 4];
