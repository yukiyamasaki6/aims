import { Switch as SwitchPrimitive } from "@base-ui/react/switch";

// base-uiのSwitchを包んだオンオフ。値の状態は使う側が持ち、押すと`onCheckedChange`に次の値を渡す(使う側が確認してから値を変えてよい)。
// 項目名は、使う側がlabel要素で`id`へ関連付ける。
function Switch({
  id,
  checked,
  disabled,
  onCheckedChange,
  testId,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  testId?: string;
}) {
  return (
    <SwitchPrimitive.Root
      id={id}
      data-testid={testId}
      checked={checked}
      disabled={disabled}
      onCheckedChange={(next) => onCheckedChange(next)}
      className="relative inline-flex h-6 w-10 shrink-0 items-center rounded-full bg-input p-0.5 transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50"
    >
      <SwitchPrimitive.Thumb className="size-5 rounded-full bg-background shadow-sm transition-transform duration-200 data-checked:translate-x-4 motion-reduce:transition-none" />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
