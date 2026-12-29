"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { FieldError, Input } from "@/ui";
import type { CountInputValidation } from "../rules";
import { type CountCommit, countCommitOf, countTextOf } from "./count-input";
import { Stat } from "./stat";

type InvalidCount = Extract<CountCommit, { kind: "invalid" }>["validation"];

// 欄に直接打つ数(小計、近射の射数)の入力欄。中央に大きく置き、項目名を欄の上に置く(小計と射数で同じ見た目)。
// Enterかフォーカスが外れたときに検査して保存する。入力を始めたときと同じ値は送らない。
// 無効な値は、欄を赤い枠にして欄の下に理由を出し、保存せず、欄は入力した値のまま残す。Enterで無効なら、フォーカスを欄に残す。
// 欄を押してフォーカスが入ると、カーソルを値の末尾に置く(選択範囲を扱えるよう、数値の欄でなく文字の欄に数字の画面キーボードを出す)。
// 編集していない間は、渡された値(他の端末の変更やカウンターを含む)を表示する。
export function CountField({
  id,
  label,
  value,
  validate,
  disabled,
  onCommit,
}: {
  id: string;
  label: string;
  value: number | null;
  validate: (raw: string) => CountInputValidation;
  disabled?: boolean;
  onCommit: (value: number) => void;
}) {
  const t = useTranslations("rounds");
  // 編集中の文字列と、入力を始めたときの値。編集していなければnull。
  const [editing, setEditing] = useState<{
    start: number | null;
    text: string;
  } | null>(null);
  const [invalid, setInvalid] = useState<InvalidCount | null>(null);
  // Enterで確定した直後の、フォーカスが外れたことによる確定を飛ばす(同じ描画の古い編集の状態で2度送らないため)。
  const committedByEnter = useRef(false);

  // 確定する。無効ならfalseを返す。
  function commit(): boolean {
    if (!editing) return true;
    const result = countCommitOf(editing.start, editing.text, validate);
    if (result.kind === "invalid") {
      setInvalid(result.validation);
      return false;
    }
    setEditing(null);
    setInvalid(null);
    if (result.kind === "save") onCommit(result.value);
    return true;
  }

  const error =
    invalid === null
      ? undefined
      : invalid.error === "tooLarge"
        ? t("distanceConfigError.tooLarge", { max: String(invalid.max) })
        : t(`countInputError.${invalid.error}`);
  // 理由は、項目名と欄の組の下に出す。
  return (
    <FieldError errorId={`${id}-error`} error={error}>
      {(aria) => (
        <div className="flex justify-center text-center">
          <Stat label={<label htmlFor={id}>{label}</label>}>
            <div className="w-28">
              <Input
                {...aria}
                id={id}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                data-testid={id}
                className="h-14 text-center font-semibold text-3xl tabular-nums"
                value={editing ? editing.text : countTextOf(value)}
                disabled={disabled}
                onFocus={(e) => {
                  const input = e.currentTarget;
                  setEditing(
                    (current) =>
                      current ?? { start: value, text: countTextOf(value) },
                  );
                  // 押した位置へカーソルを置く既定の動作の後に、末尾へ動かす。
                  requestAnimationFrame(() => {
                    const end = input.value.length;
                    input.setSelectionRange(end, end);
                  });
                }}
                onChange={(e) =>
                  setEditing((current) => ({
                    start: current ? current.start : value,
                    text: e.target.value,
                  }))
                }
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  // 無効なら、入力欄がEnterでフォーカスを外す動作を止めて、欄に残す。有効なら、続けて入力欄がフォーカスを外す。
                  if (commit()) committedByEnter.current = true;
                  else e.preventDefault();
                }}
                onBlur={() => {
                  if (committedByEnter.current) {
                    committedByEnter.current = false;
                    return;
                  }
                  commit();
                }}
              />
            </div>
          </Stat>
        </div>
      )}
    </FieldError>
  );
}
