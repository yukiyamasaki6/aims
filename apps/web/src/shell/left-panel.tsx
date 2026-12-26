"use client";

import {
  House,
  ListOrdered,
  Menu,
  Plus,
  Settings,
  UsersRound,
  X,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type ReactNode,
  type TouchEvent,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  NEW_ROUND_PATH,
  ROUNDS_HISTORY_PATH,
  ROUNDS_PATH,
  SETTINGS_ACCOUNT_HASH,
  TEAMS_PATH,
} from "@/routes";
import { cn } from "@/ui";
import { AppLink } from "./app-link";
import { LogoLink } from "./logo-link";
import { ScreenMenuProvider } from "./screen-frame";

type SwipeStart = {
  x: number;
  y: number;
  direction: "pending" | "horizontal" | "ignored";
};

function useDrawerSwipe(onClose: () => void) {
  const start = useRef<SwipeStart | null>(null);
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  const reset = () => {
    start.current = null;
    setDragging(false);
    setOffset(0);
  };

  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches.length === 1 ? event.touches[0] : null;
    start.current = touch
      ? { x: touch.clientX, y: touch.clientY, direction: "pending" }
      : null;
  };

  const onTouchMove = (event: TouchEvent) => {
    const origin = start.current;
    const touch = event.touches[0];
    if (!origin || !touch || event.touches.length !== 1) return;

    const horizontal = touch.clientX - origin.x;
    const vertical = touch.clientY - origin.y;
    if (
      origin.direction === "pending" &&
      Math.max(Math.abs(horizontal), Math.abs(vertical)) > 8
    ) {
      origin.direction =
        horizontal < 0 && Math.abs(horizontal) > Math.abs(vertical) * 1.2
          ? "horizontal"
          : "ignored";
      if (origin.direction === "horizontal") setDragging(true);
    }
    if (origin.direction === "horizontal")
      setOffset(Math.min(0, Math.max(-256, horizontal)));
  };

  const onTouchEnd = (event: TouchEvent) => {
    const origin = start.current;
    const touch = event.changedTouches[0];
    if (origin?.direction === "horizontal") event.preventDefault();
    const shouldClose =
      origin?.direction === "horizontal" &&
      touch &&
      touch.clientX - origin.x < -64;
    reset();
    if (shouldClose) onClose();
  };

  return {
    handlers: { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: reset },
    offset,
    dragging,
  };
}

const WIDE_QUERY = "(min-width: 768px)";

function subscribeWide(onChange: () => void) {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

// 幅768px以上か。サーバーと水和時はfalse。ドロワーが開いている間に本文を操作できなくし、Escで閉じるかの判定だけに使う。
function useWide() {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false,
  );
}

// ドロワーが開いていて幅768px未満の間だけ、Escで閉じる。
function useDrawerEscape(active: boolean, onClose: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [active, onClose]);
}

// children: 本文領域。onOpenSettings: 設定パネルを開く操作(入口が設定の経路の操作から渡す)。
// teamItems: 「チーム」の見出しの下の行(入口が渡す)。onOpen: ドロワーか列を開いたときに呼ぶ。
export function LeftPanel({
  children,
  onOpenSettings,
  teamItems,
  onOpen,
}: {
  children: ReactNode;
  onOpenSettings: () => void;
  teamItems: PanelNav["teamItems"];
  onOpen: () => void;
}) {
  // 画面の幅768px未満のドロワーと、768px以上の縦の列は別の枠で、それぞれの開閉を持つ。初期値は固定で、幅で分岐しない。
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(true);
  // ホーム・点数一覧・チーム・設定の項目の押下は、ドロワーの値だけを閉にする。列の値は変えない。
  const closeDrawer = () => setDrawerOpen(false);
  const closeRail = () => setRailOpen(false);
  // 幅を広げるとドロワーは見えなくなるが、開閉の値は開のまま残る。狭い間だけ本文を操作できなくし、Escを受ける。
  const wide = useWide();
  const modal = drawerOpen && !wide;
  const swipe = useDrawerSwipe(closeDrawer);
  useDrawerEscape(modal, closeDrawer);
  // 「設定」項目の押下は、ドロワーを閉じ(列は変えない)、設定パネルを開く。
  const nav: PanelNav = {
    teamItems,
    onNavigate: closeDrawer,
    onOpenSettings: () => {
      closeDrawer();
      onOpenSettings();
    },
  };

  return (
    <>
      <Scrim
        open={drawerOpen}
        onClose={closeDrawer}
        swipe={swipe.handlers}
        offset={swipe.offset}
        dragging={swipe.dragging}
      />

      <DrawerFrame
        open={drawerOpen}
        onClose={closeDrawer}
        nav={nav}
        swipe={swipe.handlers}
        offset={swipe.offset}
        dragging={swipe.dragging}
      />

      <RailFrame open={railOpen} onClose={closeRail} nav={nav} />

      <ContentArea
        inert={modal}
        railOpen={railOpen}
        onOpenDrawer={() => {
          setDrawerOpen(true);
          onOpen();
        }}
        onOpenRail={() => {
          setRailOpen(true);
          onOpen();
        }}
      >
        {children}
      </ContentArea>
    </>
  );
}

// 本文領域。メニューの部品(ドロワー用と、列が閉じている間の列用のメニューボタン)を文脈で画面へ渡す。
function ContentArea({
  inert,
  railOpen,
  onOpenDrawer,
  onOpenRail,
  children,
}: {
  inert: boolean;
  railOpen: boolean;
  onOpenDrawer: () => void;
  onOpenRail: () => void;
  children: ReactNode;
}) {
  return (
    <div inert={inert} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ScreenMenuProvider
        menu={
          <>
            <MenuButton onOpen={onOpenDrawer} className="md:hidden" />
            {!railOpen && (
              <MenuButton onOpen={onOpenRail} className="max-md:hidden" />
            )}
          </>
        }
      >
        {children}
      </ScreenMenuProvider>
    </div>
  );
}

function DrawerFrame({
  open,
  onClose,
  nav,
  swipe,
  offset,
  dragging,
}: {
  open: boolean;
  onClose: () => void;
  nav: PanelNav;
  swipe: ReturnType<typeof useDrawerSwipe>["handlers"];
  offset: number;
  dragging: boolean;
}) {
  return (
    <aside
      {...swipe}
      style={{
        transform: `translateX(${offset}px)`,
        touchAction: "pan-y pinch-zoom",
      }}
      className={cn(
        "fixed inset-y-0 left-0 z-50 flex w-64 -translate-x-full flex-col overflow-y-auto border-r bg-card text-card-foreground md:hidden",
        // 閉じるときは、動きの終わりまで見せる。
        dragging
          ? "transition-none"
          : "transition-[transform,translate,visibility] duration-200",
        open ? "translate-x-0" : "invisible",
      )}
    >
      <PanelTopRow onClose={onClose} />

      <PanelBody nav={nav} />
    </aside>
  );
}

// 幅は外枠が切り取り、内枠は固定幅にする。閉じる途中で中身が折り返さず、境界線も幅0で消える。
function RailFrame({
  open,
  onClose,
  nav,
}: {
  open: boolean;
  onClose: () => void;
  nav: PanelNav;
}) {
  return (
    <aside
      className={cn(
        // 閉じるときは、動きの終わりまで見せる。
        "shrink-0 overflow-hidden transition-[width,visibility] duration-200 max-md:hidden",
        open ? "w-56" : "invisible w-0",
      )}
    >
      <div className="flex h-full w-56 flex-col overflow-y-auto border-r bg-card text-card-foreground">
        <PanelTopRow onClose={onClose} />
        <PanelBody nav={nav} />
      </div>
    </aside>
  );
}

// ドロワーと縦の列に共通の最上段。画面のヘッダー行と同じ高さ45pxで、下線は引かない。
// 中身はヘッダーの線を除いた行と同じ上端から44pxの範囲に置き、アイコンとロゴの位置をヘッダーと揃える。
function PanelTopRow({ onClose }: { onClose: () => void }) {
  const t = useTranslations("navigation");
  return (
    <div className="h-[45px] shrink-0">
      <div className="flex h-11 items-center gap-2 px-1.5">
        <button
          type="button"
          onClick={onClose}
          aria-label={t("leftPanelCloseMenu")}
          className="flex shrink-0 items-center p-1.5"
        >
          <X className="size-5" />
        </button>
        <LogoLink />
      </div>
    </div>
  );
}

function navItemClassName(current: boolean) {
  return cn(
    "flex items-center gap-2 rounded-lg px-3 py-3 text-sm transition-colors",
    current ? "bg-foreground/10 font-medium" : "hover:bg-foreground/5",
  );
}

// 現在のビューの項目に、aria-current="page"と現在の見た目を付ける。パスが項目の行き先と等しい項目に付け、設定パネルの開閉には依らない。詳細・ラウンドの開始画面ではホーム・履歴のどちらにも付かない。
export function LeftPanelItem({
  href,
  onNavigate,
  children,
}: {
  href: string;
  onNavigate: () => void;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const current = pathname === href;
  return (
    <AppLink
      href={href}
      onClick={onNavigate}
      aria-current={current ? "page" : undefined}
      className={navItemClassName(current)}
    >
      {children}
    </AppLink>
  );
}

// パネルの中身に渡すもの。onNavigate: 画面へ移る項目の押下。onOpenSettings: 「設定」項目の押下。teamItems: 所属するチームの行。
type PanelNav = {
  teamItems: (onNavigate: () => void) => ReactNode;
  onNavigate: () => void;
  onOpenSettings: () => void;
};

// ラウンドの開始画面への入口。押すとドロワーを閉じる。
function StartRoundLink({ onNavigate }: { onNavigate: () => void }) {
  const t = useTranslations("navigation");
  return (
    <div className="px-2 pt-1 pb-5">
      <AppLink
        href={NEW_ROUND_PATH}
        onClick={onNavigate}
        // transition-allだと継承したvisibilityの切替が遅れ、閉じたパネルの中身が閉じた後も届く。色だけに限る。
        className="flex w-full items-center gap-2 rounded-lg px-3 py-3 font-medium text-sm transition-colors hover:bg-foreground/5"
      >
        <Plus aria-hidden="true" className="size-5 shrink-0" />
        {t("leftPanelStartRound")}
      </AppLink>
    </div>
  );
}

function PanelBody({ nav }: { nav: PanelNav }) {
  const t = useTranslations("navigation");
  return (
    <>
      <StartRoundLink onNavigate={nav.onNavigate} />

      <nav className="flex flex-1 flex-col px-2">
        <LeftPanelItem href={ROUNDS_PATH} onNavigate={nav.onNavigate}>
          <House aria-hidden="true" className="size-5 shrink-0" />
          {t("leftPanelHome")}
        </LeftPanelItem>
        <LeftPanelItem href={ROUNDS_HISTORY_PATH} onNavigate={nav.onNavigate}>
          <ListOrdered aria-hidden="true" className="size-5 shrink-0" />
          {t("leftPanelHistory")}
        </LeftPanelItem>
        <LeftPanelItem href={TEAMS_PATH} onNavigate={nav.onNavigate}>
          <UsersRound aria-hidden="true" className="size-5 shrink-0" />
          {t("leftPanelTeams")}
          {/* 押すと移る先が参加と作成の画面であることを示す印。見出しのリンクの一部である。 */}
          <Plus aria-hidden="true" className="ml-auto size-5 shrink-0" />
        </LeftPanelItem>
        {nav.teamItems(nav.onNavigate)}
      </nav>

      <div className="flex flex-col p-2">
        {/* 画面を移らずに設定パネルを開く。hrefは開いたときのハッシュで、押下は既定の動作を止める。 */}
        <a
          href={SETTINGS_ACCOUNT_HASH}
          onClick={(event) => {
            event.preventDefault();
            nav.onOpenSettings();
          }}
          className={navItemClassName(false)}
        >
          <Settings aria-hidden="true" className="size-5 shrink-0" />
          {t("leftPanelSettings")}
        </a>
      </div>
    </>
  );
}

// ドロワーと縦の列の開き口。画面のヘッダー行の先頭に、ScreenFrameが置く。className: 表示する幅の指定。
function MenuButton({
  onOpen,
  className,
}: {
  onOpen: () => void;
  className: string;
}) {
  const t = useTranslations("navigation");
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("leftPanelOpenMenu")}
      className={cn("flex shrink-0 items-center p-1", className)}
    >
      <Menu className="size-6" />
    </button>
  );
}

function Scrim({
  open,
  onClose,
  swipe,
  offset,
  dragging,
}: {
  open: boolean;
  onClose: () => void;
  swipe: ReturnType<typeof useDrawerSwipe>["handlers"];
  offset: number;
  dragging: boolean;
}) {
  return (
    <button
      {...swipe}
      style={{
        opacity: open ? Math.max(0, 1 + offset / 256) : 0,
        touchAction: "pan-y pinch-zoom",
      }}
      type="button"
      aria-hidden
      tabIndex={-1}
      onClick={onClose}
      className={cn(
        "fixed inset-0 z-40 bg-black/40 md:hidden",
        dragging
          ? "transition-none"
          : "transition-[opacity,visibility] duration-200",
        open ? "visible" : "invisible pointer-events-none",
      )}
    />
  );
}
