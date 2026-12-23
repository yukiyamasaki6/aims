import type { ReactNode } from "react";
import { Select } from "./select";

// Selectの値は文字列のため、値を選ばないこと(null)を表す値。選択肢には渡すが、呼ぶ側の値には現れない。
const NONE = "none";

// 先頭に「値を選ばない」項目を持つ単一選択。値とnullの写しは、ここだけが持つ。
// 選択肢の`icon`は、選択の部品へそのまま渡す(文言の前に並ぶ飾りの絵)。
// 「値を選ばない」項目の文(「指定なし」「未登録」など)は、業務の文言なので呼ぶ側が渡す。
export function NullableSelect<T extends string>({
  label,
  labelHidden,
  noneLabel,
  options,
  value,
  onChange,
  testId,
  className,
  disabled,
}: {
  label: string;
  // 見出しを出さず、読み上げの名前だけにする。
  labelHidden?: boolean;
  noneLabel: string;
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  value: T | null;
  onChange: (value: T | null) => void;
  testId?: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <Select
      label={label}
      labelHidden={labelHidden}
      disabled={disabled}
      options={[{ value: NONE, label: noneLabel }, ...options]}
      value={value ?? NONE}
      onChange={(next) =>
        onChange(options.find((option) => option.value === next)?.value ?? null)
      }
      testId={testId}
      className={className}
    />
  );
}
