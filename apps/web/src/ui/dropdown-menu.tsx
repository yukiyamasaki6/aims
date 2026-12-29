import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn";

// メニューを開いている間も、外の操作を1回押すだけで、その操作が行われメニューが閉じるよう、modalにしない(modalは周りを不活性にし、最初の押下を閉じることに使う)。
function DropdownMenu(
  props: Omit<ComponentProps<typeof MenuPrimitive.Root>, "modal">,
) {
  return <MenuPrimitive.Root {...props} modal={false} />;
}

const DropdownMenuTrigger = MenuPrimitive.Trigger;

// 末尾揃えで、トリガーから4px離して出す。
function DropdownMenuContent({ children }: { children: ReactNode }) {
  return (
    <MenuPrimitive.Portal>
      {/* Portalでbody直下に出るが、Positionerは既定でz-indexを持たない。スクロール中のsticky(z-10〜z-30)の下に隠れないよう、Dialogと同じz-50にする */}
      <MenuPrimitive.Positioner align="end" sideOffset={4} className="z-50">
        <MenuPrimitive.Popup className="min-w-32 rounded-lg border bg-card p-1 text-card-foreground shadow-lg outline-none">
          {children}
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

function DropdownMenuItem({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.Item>) {
  return (
    <MenuPrimitive.Item
      className={cn(
        "rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-muted",
        className,
      )}
      {...props}
    />
  );
}

// 項目のまとまりを分ける線。
function DropdownMenuSeparator() {
  return <MenuPrimitive.Separator className="my-1 h-px bg-border" />;
}

export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
};
