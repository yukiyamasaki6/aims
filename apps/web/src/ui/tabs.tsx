import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import type { ReactNode } from "react";

type TabOption = { value: string; label: ReactNode };

// タブの並びと、選んだタブの中身。並びは折り返さず、はみ出すと並びだけが横にスクロールする。名前は読み上げ用で画面に出さない。値の状態は使う側が持つ。
function Tabs({
  label,
  options,
  value,
  onChange,
  children,
}: {
  label: string;
  options: readonly TabOption[];
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <TabsPrimitive.Root
      value={value}
      onValueChange={(next) => onChange(next as string)}
      className="flex flex-col gap-4"
    >
      <TabsPrimitive.List
        aria-label={label}
        className="flex overflow-x-auto border-b"
      >
        {options.map((option) => (
          <TabsPrimitive.Tab
            key={option.value}
            value={option.value}
            className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap border-transparent border-b-2 px-3 py-2 text-muted-foreground text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset data-active:border-foreground data-active:font-semibold data-active:text-foreground"
          >
            {option.label}
          </TabsPrimitive.Tab>
        ))}
      </TabsPrimitive.List>
      <TabsPrimitive.Panel value={value}>{children}</TabsPrimitive.Panel>
    </TabsPrimitive.Root>
  );
}

export { Tabs };
