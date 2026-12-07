import { Popover } from "@base-ui/react/popover";
import { type ReactNode, useCallback, useRef } from "react";
import { cn } from "@/lib/utils";

// ヘッダーの開くボタンの直下に、右端をそろえて出すパネル。呼び出し側の非モーダルの`Popover.Root`の中に置く。
// 幅は中身に合わせ、画面の端から16pxを空け、上へは返さない。下に入らない分は、`HeaderPanelScrollArea`の中身がスクロールする。それでも入らないほど低い画面では、パネル全体がスクロールする。
export function HeaderPanel({
  className,
  keepFocus = false,
  children,
}: {
  className?: string;
  // 利用者の操作によらず開くときに指定する。操作中の対象からフォーカスを移さず、ダイアログやメニューの下に出す。
  keepFocus?: boolean;
  children: ReactNode;
}) {
  // 開いたとき入力欄へ自動でフォーカスせず、パネル自身へ移す(キーボードが勝手に出ないようにするため)。共通のダイアログ部品と同じく、マウント時に移す。
  const keepFocusRef = useRef(keepFocus);
  keepFocusRef.current = keepFocus;
  const focusOnOpen = useCallback((node: HTMLDivElement | null) => {
    if (!keepFocusRef.current) node?.focus({ preventScroll: true });
  }, []);
  return (
    <Popover.Portal>
      <Popover.Positioner
        align="end"
        sideOffset={4}
        collisionPadding={16}
        collisionAvoidance={{ side: "none", align: "shift" }}
        className={keepFocus ? "z-40" : "z-50"}
      >
        <Popover.Popup
          ref={focusOnOpen}
          initialFocus={false}
          className={cn(
            "flex max-h-(--available-height) w-max max-w-[calc(100vw-2rem)] flex-col overflow-y-auto rounded-xl border bg-muted p-4 text-card-foreground outline-none",
            className,
          )}
        >
          {children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  );
}

// パネルの中で、入り切らないときにスクロールする部分。スクロールする範囲は、パネルの余白を含めて上と左右の端までにする。この下に置くものは常に見える。
export function HeaderPanelScrollArea({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-4 -mt-4 min-h-0 overflow-y-auto px-4 pt-4">
      {children}
    </div>
  );
}
