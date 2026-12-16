import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import type { ReactNode } from "react";
import { cn } from "./cn";
import { focusWithoutScroll } from "./focus-without-scroll";

// 背景を暗くしないポップオーバー。既定でmodalにしないので、開いている間も外側を操作でき、外側を押すと、閉じると同時に押した対象の操作も行われる。
const Popover = PopoverPrimitive.Root;
const PopoverTrigger = PopoverPrimitive.Trigger;
const PopoverTitle = PopoverPrimitive.Title;

// ヘッダーの開くボタンの直下に、ボタンと中央をそろえて出すパネル。画面の端に入らない分は横へずらす。`Popover`の中に置く。
// 幅は中身に合わせ、画面の端から16pxを空け、上へは返さない。下に入らない分は、`HeaderPanelScrollArea`の中身がスクロールする。それでも入らないほど低い画面では、パネル全体がスクロールする。
function HeaderPanel({
  className,
  label,
  children,
}: {
  className?: string;
  // パネルの名前。見出しを置かないときに渡す。
  label?: string;
  children: ReactNode;
}) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        align="center"
        sideOffset={4}
        collisionPadding={16}
        collisionAvoidance={{ side: "none", align: "shift" }}
        className="z-50"
      >
        {/* 開いたとき入力欄へ自動でフォーカスせず、パネル自身へ移す(キーボードが勝手に出ないようにするため)。ダイアログと同じく、マウント時に移す。 */}
        <PopoverPrimitive.Popup
          ref={focusWithoutScroll}
          initialFocus={false}
          aria-label={label}
          className={cn(
            "flex max-h-(--available-height) w-max max-w-[calc(100vw-2rem)] flex-col overflow-y-auto rounded-xl border bg-card p-4 text-card-foreground shadow-lg outline-none",
            className,
          )}
        >
          {children}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

// パネルの中で、入り切らないときにスクロールする部分。スクロールする範囲は、パネルの余白を含めて上と左右の端までにする。この下に置くものは常に見える。
function HeaderPanelScrollArea({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-4 -mt-4 min-h-0 overflow-y-auto px-4 pt-4">
      {children}
    </div>
  );
}

// 開くボタンの直下に、ボタン以上の幅で出す一覧の枠(選択欄の一覧と同じ見た目)。`Popover`の中に置く。
function PopoverListContent({ children }: { children: ReactNode }) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner sideOffset={4} className="z-[60]">
        <PopoverPrimitive.Popup className="max-h-(--available-height) min-w-(--anchor-width) overflow-y-auto rounded-lg border bg-card p-1 text-card-foreground shadow-md outline-none">
          {children}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

export {
  HeaderPanel,
  HeaderPanelScrollArea,
  Popover,
  PopoverListContent,
  PopoverTitle,
  PopoverTrigger,
};
