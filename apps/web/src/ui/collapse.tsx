import { Collapsible } from "@base-ui/react/collapsible";
import type { ReactNode } from "react";

// 開閉の状態を外から受け取り、高さを変えて中身を出し入れする枠。閉じきった中身は描かない。動きを減らす設定では、すぐに開閉する。
export function Collapse({
  open,
  children,
}: {
  open: boolean;
  children: ReactNode;
}) {
  return (
    <Collapsible.Root open={open}>
      <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        {children}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
