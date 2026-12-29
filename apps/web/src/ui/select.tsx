import { Select as SelectPrimitive } from "@base-ui/react/select";
import type { ReactNode } from "react";

import { cn } from "./cn";

// `icon`は任意の飾りの絵で、文言の前に並べる。意味は文言が伝えるので、使う側が読み上げから外した絵を渡す。
type SelectOption<V extends string> = {
  value: V;
  label: string;
  icon?: ReactNode;
};
type SelectAction = { label: string; icon?: ReactNode; onSelect: () => void };

// 操作の項目の値。選択肢の値とは重ならない。
const ACTION_VALUE = "select-action";

const ITEM_CLASS =
  "rounded-md px-2 py-1.5 text-base outline-none data-highlighted:bg-muted data-selected:font-semibold";

// base-uiのSelectを包んだ選択欄。項目名はラベルで、トリガーへ関連付ける。見出しを出さない場所では`labelHidden`で、ラベルを描かず、トリガーの名前(`aria-label`)にする(文字列の項目名に限る)。必須の印などは、使う側が項目名(ReactNode)として渡す。
// 値の状態は使う側が持ち、値の型は選択肢の値の型にそろう。未選択の表示も、選択肢の1つとして使う側が渡す。値が選択肢に無ければ、空で示す。
// `action`は、選択肢の下に線で区切って置く操作で、選ぶと一覧を閉じて`onSelect`を呼び、値は変えない。キーボードでは選択肢と続けて選べる。
function Select<V extends string>({
  label,
  labelHidden = false,
  disabled,
  options,
  value,
  onChange,
  testId,
  className,
  action,
}: {
  label: ReactNode;
  labelHidden?: boolean;
  disabled?: boolean;
  options: readonly SelectOption<V>[];
  value: V;
  onChange: (value: V) => void;
  testId?: string;
  className?: string;
  action?: SelectAction;
}) {
  return (
    <SelectPrimitive.Root
      items={options}
      value={value}
      disabled={disabled}
      // 開いている間も周りの操作を妨げない(既定のmodalは周りを不活性にし、別のSelectやボタンの押下を吸収する)。
      modal={false}
      // 型はnullを含むが、値は選択肢からしか届かない(base-uiは項目の値と自動入力の一致でだけ変更を通知し、nullでは呼ばない)。
      onValueChange={(next) => {
        if (next === ACTION_VALUE) action?.onSelect();
        else onChange(next as V);
      }}
    >
      <div className={cn("flex min-w-0 flex-col gap-1", className)}>
        {!labelHidden && (
          <SelectPrimitive.Label className="text-muted-foreground text-xs">
            {label}
          </SelectPrimitive.Label>
        )}
        <SelectPrimitive.Trigger
          aria-label={
            labelHidden && typeof label === "string" ? label : undefined
          }
          data-testid={testId}
          className="flex h-8 w-full min-w-0 items-center justify-between gap-1 rounded-lg border border-input bg-transparent px-2 py-1 text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <SelectPrimitive.Value className="min-w-0 truncate">
            {(current: V) => (
              <OptionContent
                option={options.find((o) => o.value === current)}
              />
            )}
          </SelectPrimitive.Value>
          <SelectPrimitive.Icon className="text-muted-foreground">
            <svg
              aria-hidden="true"
              viewBox="0 0 12 12"
              className="size-3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M2.5 4.5 6 8l3.5-3.5" />
            </svg>
          </SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>
      </div>
      <SelectPrimitive.Portal>
        {/* Dialogと同じz-50にし、後から開いたものを前に出す。開いている間に出たDialogは一覧を覆い、Dialogの中で開いた一覧はDialogの前に出る。 */}
        <SelectPrimitive.Positioner
          alignItemWithTrigger={false}
          sideOffset={4}
          className="z-50"
        >
          <SelectPrimitive.Popup className="max-h-(--available-height) min-w-(--anchor-width) overflow-y-auto rounded-lg border bg-card p-1 text-card-foreground shadow-md outline-none">
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value}
                value={o.value}
                className={ITEM_CLASS}
              >
                <SelectPrimitive.ItemText>
                  <OptionContent option={o} />
                </SelectPrimitive.ItemText>
              </SelectPrimitive.Item>
            ))}
            {action && <ActionItem label={action.label} icon={action.icon} />}
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

// 選択肢と操作の表示。絵があれば、文言の前に並べる。絵が無ければ文言だけを描く。
function OptionContent({
  option,
}: {
  option: { label: string; icon?: ReactNode } | undefined;
}) {
  if (!option) return null;
  if (!option.icon) return option.label;
  return (
    <span className="inline-flex items-center gap-1.5 align-middle">
      {option.icon}
      {option.label}
    </span>
  );
}

// 操作の項目と、選択肢との区切りの線。
function ActionItem({ label, icon }: { label: string; icon?: ReactNode }) {
  return (
    <>
      <SelectPrimitive.Separator className="my-1 h-px bg-border" />
      <SelectPrimitive.Item value={ACTION_VALUE} className={ITEM_CLASS}>
        <SelectPrimitive.ItemText>
          <OptionContent option={{ label, icon }} />
        </SelectPrimitive.ItemText>
      </SelectPrimitive.Item>
    </>
  );
}

export { Select };
