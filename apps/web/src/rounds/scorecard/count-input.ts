// 欄に直接打つ数(小計、近射の射数)の確定と、射数のカウンターの判断。画面の寿命の状態だけに関わる。
import { ARROW_COUNT_MAX, type CountInputValidation } from "../rules";

// 欄を確定したときの扱い。unchanged: 入力を始めたときと同じ値で、送らない。invalid: 無効で、送らずに理由を出す。save: 値を送る。
export type CountCommit =
  | { kind: "unchanged" }
  | {
      kind: "invalid";
      validation: Exclude<CountInputValidation, { type: "valid" }>;
    }
  | { kind: "save"; value: number };

// 欄に表示する文字列。値が無ければ空。
export function countTextOf(value: number | null): string {
  return value === null ? "" : String(value);
}

// 入力を始めたときの値`start`と、確定したときの欄の文字列`text`から、扱いを決める。文字列が始めたときのままなら、検証せずに送らない。
export function countCommitOf(
  start: number | null,
  text: string,
  validate: (raw: string) => CountInputValidation,
): CountCommit {
  if (text === countTextOf(start)) return { kind: "unchanged" };
  const validation = validate(text);
  if (validation.type === "invalid") return { kind: "invalid", validation };
  if (validation.value === start) return { kind: "unchanged" };
  return { kind: "save", value: validation.value };
}

// 射数を増減するボタンの刻み。
export const ARROW_COUNT_STEPS = [-1, 1, 3, 6] as const;

// 射数を`step`だけ増減した値。0〜上限に収める。値が変わらなければnull(操作を積まない)。
export function steppedArrowCount(
  current: number,
  step: number,
): number | null {
  const next = Math.min(ARROW_COUNT_MAX, Math.max(0, current + step));
  return next === current ? null : next;
}
