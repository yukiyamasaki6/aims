// 値の語彙と上限。どれもサーバーが表の制約と手続きで同じ値を裁定するので、上限を変えるときはmigrationと同じ変更で直す(照合は`limits.test.ts`)。

// 選択肢は、値と並びだけを持つ。表示名は、文言の一覧が値ごとに持つ。
export const FORMAT_OPTIONS = ["outdoor", "indoor", "field"] as const;
export type FormatOption = (typeof FORMAT_OPTIONS)[number];

export const BOW_TYPE_OPTIONS = ["recurve", "compound", "barebow"] as const;
export type BowTypeOption = (typeof BOW_TYPE_OPTIONS)[number];

// ラウンド名・プリセット名は、一覧・要約行のどちらも折り返し・省略に対応していないため、表示崩れを防ぐ目的で上限を設ける。
export const NAME_MAX_LENGTH = 50;

// 距離(m)・総エンド数・射数/エンドの実用上の上限。
export const DISTANCE_LIMITS = {
  distance: 100,
  totalEnds: 60,
  arrowsPerEnd: 12,
} as const;

// 名前が上限を超えるか。文字数はサーバーの`char_length`と同じく、コードポイントで数える(UTF-16の単位で数えると絵文字が2文字になる)。
export function exceedsNameLimit(name: string): boolean {
  return [...name].length > NAME_MAX_LENGTH;
}
