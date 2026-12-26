import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ROUNDS_HISTORY_PATH, ROUNDS_PATH, TEAMS_PATH } from "@/routes";
import {
  AppLinkProvider,
  createBrowserPageNavigation,
  LeftPanel,
  LeftPanelItem,
  ScreenFrame,
} from ".";
import {
  type FakeViewport,
  installFakeViewport,
} from "./fake-viewport-test-helpers";

const navigationText = translatorFor("navigation");

const nav = vi.hoisted(() => ({ pathname: "/rounds" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

let viewport: FakeViewport;

// 既定は幅768px未満(ドロワーが開いている間に本文を操作できなくし、Escで閉じる幅)。
beforeEach(() => {
  nav.pathname = "/rounds";
  viewport = installFakeViewport();
});

afterEach(() => {
  viewport.restore();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

// ドロワーの開き口はScreenFrameが置くため、ヘッダー枠を描く子を持たせる。
const TEAM_ROW_PATH = "/teams/123e4567-e89b-12d3-a456-426614174000";

// 「チーム」のまとまりの代役。まとまりは`teams`が持つので、パネルの項目の部品で1行を返す。
const teamSection = (onNavigate: () => void) => (
  <LeftPanelItem href={TEAM_ROW_PATH} onNavigate={onNavigate}>
    朝練
  </LeftPanelItem>
);

function PanelWithFrame({
  onOpenSettings = () => {},
  onOpen = () => {},
}: {
  onOpenSettings?: () => void;
  onOpen?: () => void;
}) {
  return (
    <AppLinkProvider follow={createBrowserPageNavigation().go}>
      <LeftPanel
        onOpenSettings={onOpenSettings}
        onOpen={onOpen}
        teamSection={teamSection}
      >
        <ScreenFrame title="ホーム">
          <p>本文</p>
        </ScreenFrame>
      </LeftPanel>
    </AppLinkProvider>
  );
}

function openMenuButtons() {
  return screen.getAllByRole("button", {
    name: navigationText("leftPanelOpenMenu"),
  });
}

function openMenuButton() {
  return screen.getByRole("button", {
    name: navigationText("leftPanelOpenMenu"),
  });
}

// jsdomはCSSを当てないため、ドロワーの閉じるボタン、列の閉じるボタンがDOM順に並ぶ。
function closeMenuButtons() {
  return screen.getAllByRole("button", {
    name: navigationText("leftPanelCloseMenu"),
  });
}

// 背景は常にaria-hiddenで名前を持たず、役割では取れないため、属性で取る。
function drawerBackdrop() {
  const backdrop = document.querySelector<HTMLElement>(
    'button[aria-hidden="true"]',
  );
  if (!backdrop) throw new Error("ドロワーの背景が見つかりません");
  return backdrop;
}

// ドラッグに追従している途中の背景は、全く見えない状態(0)でも全て見える状態(1)でもない。
function partiallyVisible(backdrop: HTMLElement) {
  const opacity = Number(backdrop.style.opacity);
  return opacity > 0 && opacity < 1;
}

function drawerCloseButton() {
  return closeMenuButtons()[0];
}

function railCloseButton() {
  return closeMenuButtons()[1];
}

function drawerPanel() {
  const panel = drawerCloseButton().closest("aside");
  if (!panel) throw new Error("ドロワーのパネルが見つかりません");
  return panel;
}

function railPanel() {
  const panel = railCloseButton().closest("aside");
  if (!panel) throw new Error("列のパネルが見つかりません");
  return panel;
}

function drawerLink(
  name:
    | "leftPanelStartRound"
    | "leftPanelHome"
    | "leftPanelHistory"
    | "leftPanelSettings",
) {
  return within(drawerPanel()).getByRole("link", {
    name: navigationText(name),
  });
}

// 本文領域のinert。jsdomはinertでフォーカスを止めないため、属性の有無で確かめる。
function isBodyInert() {
  return document.querySelector("[inert]") !== null;
}

async function openDrawer(user: User) {
  await user.click(openMenuButton());
}

// 列用の「メニューを開く」は、列を閉じる前後の開くボタンの差分で得る。
async function closeRail(user: User) {
  const before = openMenuButtons();
  await user.click(railCloseButton());
  const added = openMenuButtons().filter((button) => !before.includes(button));
  if (added.length !== 1)
    throw new Error("列用のメニューを開くボタンが1つ増えていません");
  return added[0];
}

type User = ReturnType<typeof userEvent.setup>;

function drag(element: Element, fromX: number, toX: number) {
  fireEvent.touchStart(element, {
    touches: [{ clientX: fromX, clientY: 100 }],
  });
  fireEvent.touchMove(element, {
    touches: [{ clientX: toX, clientY: 100 }],
  });
}

describe("LeftPanel", () => {
  describe("ヘッダーのメニューボタン", () => {
    it("子がScreenFrameを描くと、メニューを開くボタンが1つ出て、押すとドロワーが展開される", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      expect(drawerBackdrop()).toHaveStyle({ opacity: "0" });

      // When
      await user.click(openMenuButton());

      // Then
      expect(openMenuButtons()).toHaveLength(1);
      expect(drawerBackdrop()).toHaveStyle({ opacity: "1" });
    });

    it("子がScreenFrameを持たないと、メニューを開くボタンは出ない", () => {
      // Given
      // When
      render(
        <AppLinkProvider follow={createBrowserPageNavigation().go}>
          <LeftPanel
            onOpenSettings={() => {}}
            onOpen={() => {}}
            teamSection={teamSection}
          >
            <p>本文</p>
          </LeftPanel>
        </AppLinkProvider>,
        { wrapper: IntlTestProvider },
      );

      // Then
      expect(
        screen.queryByRole("button", {
          name: navigationText("leftPanelOpenMenu"),
        }),
      ).toBeNull();
    });
  });

  describe("狭い画面のメニュー", () => {
    // 閉じるボタン(X)と背景は常時DOM上にあり、背景は常にaria-hiddenなので、開閉は背景のopacityで判定する。
    it("パネル内の閉じるボタンを押すと閉じる", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, {
        wrapper: IntlTestProvider,
      });
      await user.click(openMenuButton());
      const backdrop = drawerBackdrop();

      // When
      await user.click(drawerCloseButton());

      // Then
      expect(backdrop).toHaveStyle({ opacity: "0" });
    });

    it.each(["パネル内", "背景"] as const)(
      "%sで左へドラッグするとパネルと背景が追従し、離すと閉じる",
      async (origin) => {
        // Given
        const user = userEvent.setup();
        render(<PanelWithFrame />, { wrapper: IntlTestProvider });
        await user.click(openMenuButton());
        const panel = drawerPanel();
        const backdrop = drawerBackdrop();
        const target = origin === "パネル内" ? panel : backdrop;

        // When
        drag(target, 180, 80);

        // Then
        expect(panel).toHaveStyle({ transform: "translateX(-100px)" });
        expect(partiallyVisible(backdrop)).toBe(true);

        // When
        fireEvent.touchEnd(target, {
          changedTouches: [{ clientX: 80, clientY: 100 }],
        });

        // Then
        expect(backdrop).toHaveStyle({ opacity: "0" });
      },
    );

    it("短いドラッグではパネルと背景が元に戻る", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      await user.click(openMenuButton());
      const panel = drawerPanel();
      const backdrop = drawerBackdrop();

      // When
      drag(panel, 180, 150);

      // Then
      expect(panel).toHaveStyle({ transform: "translateX(-30px)" });
      expect(partiallyVisible(backdrop)).toBe(true);

      // When
      fireEvent.touchEnd(panel, {
        changedTouches: [{ clientX: 150, clientY: 100 }],
      });

      // Then
      expect(panel).toHaveStyle({ transform: "translateX(0px)" });
      expect(backdrop).toHaveStyle({ opacity: "1" });
    });

    it("縦へのドラッグでは、パネルと背景が動かず、離しても閉じない", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      await user.click(openMenuButton());
      const panel = drawerPanel();
      const backdrop = drawerBackdrop();

      // When
      fireEvent.touchStart(panel, {
        touches: [{ clientX: 180, clientY: 100 }],
      });
      fireEvent.touchMove(panel, {
        touches: [{ clientX: 170, clientY: 200 }],
      });
      fireEvent.touchMove(panel, {
        touches: [{ clientX: 80, clientY: 220 }],
      });
      fireEvent.touchEnd(panel, {
        changedTouches: [{ clientX: 80, clientY: 220 }],
      });

      // Then
      expect(panel).toHaveStyle({ transform: "translateX(0px)" });
      expect(backdrop).toHaveStyle({ opacity: "1" });
    });
  });

  describe("狭い画面のメニュー 左へのスワイプでない動き", () => {
    const finger = (clientX: number) => ({ clientX, clientY: 100 });

    it.each([
      ["右へのドラッグ", [finger(180)], [finger(280)]],
      [
        "途中で2本指になった左への動き",
        [finger(180)],
        [finger(80), finger(150)],
      ],
    ])(
      "%sでは、パネルと背景が動かず、離しても閉じない",
      async (_name, from, to) => {
        // Given
        const user = userEvent.setup();
        render(<PanelWithFrame />, { wrapper: IntlTestProvider });
        await user.click(openMenuButton());
        const panel = drawerPanel();
        const backdrop = drawerBackdrop();

        // When
        fireEvent.touchStart(panel, { touches: from });
        fireEvent.touchMove(panel, { touches: to });
        fireEvent.touchEnd(panel, { changedTouches: [to[0]] });

        // Then
        expect(panel).toHaveStyle({ transform: "translateX(0px)" });
        expect(backdrop).toHaveStyle({ opacity: "1" });
      },
    );
  });

  describe("ドロワーの背景", () => {
    it("開いた後に背景を押すと、ドロワーが閉じる", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      await openDrawer(user);
      const backdrop = drawerBackdrop();

      // When
      await user.click(backdrop);

      // Then
      expect(backdrop).toHaveStyle({ opacity: "0" });
    });
  });

  describe("ドロワーが開いている間の本文とEsc(幅768px未満)", () => {
    it("開く前は本文領域がinertでなく、開くとinertになる", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      const before = isBodyInert();

      // When
      await openDrawer(user);

      // Then
      expect(before).toBe(false);
      expect(isBodyInert()).toBe(true);
    });

    it("閉じると、本文領域のinertが外れる", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      await openDrawer(user);

      // When
      await user.click(drawerCloseButton());

      // Then
      expect(isBodyInert()).toBe(false);
    });

    it("Escを押すとドロワーが閉じる", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      await openDrawer(user);

      // When
      await user.keyboard("{Escape}");

      // Then
      expect(drawerBackdrop()).toHaveStyle({ opacity: "0" });
    });

    it("Esc以外のキーでは、ドロワーは閉じない", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      await openDrawer(user);

      // When
      await user.keyboard("a");

      // Then
      expect(drawerBackdrop()).toHaveStyle({ opacity: "1" });
      expect(isBodyInert()).toBe(true);
    });

    it("開いたまま幅768px以上になると、本文領域のinertが外れ、Escでも閉じない", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      await openDrawer(user);

      // When
      act(() => viewport.setWide(true));
      await user.keyboard("{Escape}");

      // Then
      expect(isBodyInert()).toBe(false);
      expect(drawerBackdrop()).toHaveStyle({ opacity: "1" });
    });

    it("幅768px以上から768px未満へ戻ると、開いたままで本文領域が再びinertになる", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      await openDrawer(user);
      act(() => viewport.setWide(true));

      // When
      act(() => viewport.setWide(false));

      // Then
      expect(drawerBackdrop()).toHaveStyle({ opacity: "1" });
      expect(isBodyInert()).toBe(true);
    });
  });

  describe("縦の列(幅768px以上)", () => {
    beforeEach(() => {
      viewport.setWide(true);
    });

    it("初期は列が出ていて、閉じるボタンが1つあり、列用の開くボタンは無い", () => {
      // Given
      // When
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });

      // Then
      expect(
        within(railPanel()).getAllByRole("button", {
          name: navigationText("leftPanelCloseMenu"),
        }),
      ).toHaveLength(1);
      expect(openMenuButtons()).toHaveLength(1);
    });

    it("閉じるボタンで閉じると、列用の開くボタンが増え、ドロワーは開かない", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });

      // When
      await user.click(railCloseButton());

      // Then
      expect(openMenuButtons()).toHaveLength(2);
      expect(drawerBackdrop()).toHaveStyle({ opacity: "0" });
    });

    it("閉じた後に列用の開くボタンを押すと、列用の開くボタンが消え、列の閉じるボタンが残る", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      const railMenu = await closeRail(user);

      // When
      await user.click(railMenu);

      // Then
      expect(openMenuButtons()).toHaveLength(1);
      expect(railCloseButton()).toBeInTheDocument();
      expect(drawerBackdrop()).toHaveStyle({ opacity: "0" });
    });

    it.each([
      ["leftPanelHome"],
      ["leftPanelHistory"],
      ["leftPanelSettings"],
    ] as const)("列の%sの項目を押しても、列は閉じない", async (name) => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });

      // When
      await user.click(
        within(railPanel()).getByRole("link", { name: navigationText(name) }),
      );

      // Then
      expect(railCloseButton()).toBeInTheDocument();
      expect(openMenuButtons()).toHaveLength(1);
    });

    it("列が出ている間は、本文領域がinertでなく、Escで閉じない", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });

      // When
      await user.keyboard("{Escape}");

      // Then
      expect(isBodyInert()).toBe(false);
      expect(openMenuButtons()).toHaveLength(1);
    });

    it("列を閉じた後に幅768px未満から以上へ戻しても、閉じたままである", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      await closeRail(user);

      // When
      act(() => viewport.setWide(false));
      act(() => viewport.setWide(true));

      // Then
      expect(openMenuButtons()).toHaveLength(2);
    });

    it("列を閉じた後にドロワーを開いて閉じても、列は閉じたままである", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      const railMenu = await closeRail(user);
      const drawerMenu = openMenuButtons().find(
        (button) => button !== railMenu,
      );

      // When
      await user.click(drawerMenu as HTMLElement);
      await user.click(drawerCloseButton());

      // Then
      expect(drawerBackdrop()).toHaveStyle({ opacity: "0" });
      expect(openMenuButtons()).toHaveLength(2);
    });

    it("列を開いたままドロワーを開いて閉じても、列は開いたままである", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });

      // When
      await user.click(openMenuButton());
      await user.click(drawerCloseButton());

      // Then
      expect(drawerBackdrop()).toHaveStyle({ opacity: "0" });
      expect(openMenuButtons()).toHaveLength(1);
    });
  });

  describe("ラウンドの開始ボタン", () => {
    it("ドロワーの展開中に押すと、ドロワーを閉じる", async () => {
      // Given
      window.history.replaceState(null, "", "/rounds");
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      await openDrawer(user);

      // When
      fireEvent.click(drawerLink("leftPanelStartRound"));

      // Then
      expect(drawerBackdrop()).toHaveStyle({ opacity: "0" });
    });
  });

  describe("ホーム・点数一覧の項目", () => {
    it.each([
      [ROUNDS_PATH, "leftPanelHome"],
      [ROUNDS_HISTORY_PATH, "leftPanelHistory"],
    ] as const)(
      "パスが%sのとき、%sの項目だけが現在のページになり、項目の行き先はそのパスである",
      (pathname, current) => {
        // Given
        nav.pathname = pathname;

        // When
        render(<PanelWithFrame />, { wrapper: IntlTestProvider });

        // Then
        const currentLinks = screen.getAllByRole("link", { current: "page" });
        for (const link of currentLinks) {
          expect(link).toHaveAccessibleName(navigationText(current));
        }
        expect(currentLinks.map((link) => link.getAttribute("href"))).toEqual([
          pathname,
          pathname,
        ]);
      },
    );

    it.each(["/rounds/new", "/teams/join"])(
      "パスが%s(ラウンドの開始画面・チームの参加の画面)のとき、どの項目も現在のページにならない",
      (pathname) => {
        // Given
        nav.pathname = pathname;

        // When
        render(<PanelWithFrame />, { wrapper: IntlTestProvider });

        // Then
        expect(screen.queryByRole("link", { current: "page" })).toBeNull();
      },
    );

    it.each([["leftPanelHome"], ["leftPanelHistory"]] as const)(
      "ハンバーガーでドロワーを開き、%sの項目を押すと、ドロワーが閉じる",
      async (name) => {
        // Given
        const user = userEvent.setup();
        render(<PanelWithFrame />, { wrapper: IntlTestProvider });
        await user.click(openMenuButton());

        // When
        await user.click(drawerLink(name));

        // Then
        expect(drawerBackdrop()).toHaveStyle({ opacity: "0" });
      },
    );
  });

  describe("チームのまとまり", () => {
    it.each([
      ["ドロワー", drawerPanel],
      ["列", railPanel],
    ])(
      "%sは、渡したまとまりを点数一覧の後で設定の前に描き、/teamsへのリンクを自分では持たない",
      (_name, panel) => {
        // Given

        // When
        render(<PanelWithFrame />, { wrapper: IntlTestProvider });

        // Then
        const links = within(panel()).getAllByRole("link");
        const row = within(panel()).getByRole("link", { name: "朝練" });
        const history = within(panel()).getByRole("link", {
          name: navigationText("leftPanelHistory"),
        });
        const settings = within(panel()).getByRole("link", {
          name: navigationText("leftPanelSettings"),
        });
        expect(links.indexOf(row)).toBeGreaterThan(links.indexOf(history));
        expect(links.indexOf(row)).toBeLessThan(links.indexOf(settings));
        expect(row).toHaveAttribute("href", TEAM_ROW_PATH);
        expect(
          links.filter((link) => link.getAttribute("href") === TEAMS_PATH),
        ).toEqual([]);
      },
    );

    it("パスが行の行き先のとき、その行だけが現在のページになる", () => {
      // Given
      nav.pathname = TEAM_ROW_PATH;

      // When
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });

      // Then
      const currentLinks = screen.getAllByRole("link", { current: "page" });
      expect(currentLinks).toHaveLength(2);
      for (const link of currentLinks) {
        expect(link).toHaveAccessibleName("朝練");
      }
    });

    it("ドロワーで行を押すと、ドロワーが閉じる", async () => {
      // Given
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });
      await openDrawer(user);

      // When
      await user.click(
        within(drawerPanel()).getByRole("link", { name: "朝練" }),
      );

      // Then
      expect(drawerBackdrop()).toHaveStyle({ opacity: "0" });
    });

    it("列で行を押しても、列は閉じない", async () => {
      // Given
      viewport.setWide(true);
      const user = userEvent.setup();
      render(<PanelWithFrame />, { wrapper: IntlTestProvider });

      // When
      await user.click(within(railPanel()).getByRole("link", { name: "朝練" }));

      // Then
      expect(openMenuButtons()).toHaveLength(1);
    });
  });

  describe("開いたことの通知", () => {
    it("描いただけでは、知らせない", () => {
      // Given
      const onOpen = vi.fn();

      // When
      render(<PanelWithFrame onOpen={onOpen} />, { wrapper: IntlTestProvider });

      // Then
      expect(onOpen).not.toHaveBeenCalled();
    });

    it("ドロワーを開くと、1回知らせる", async () => {
      // Given
      const user = userEvent.setup();
      const onOpen = vi.fn();
      render(<PanelWithFrame onOpen={onOpen} />, { wrapper: IntlTestProvider });

      // When
      await openDrawer(user);

      // Then
      expect(onOpen).toHaveBeenCalledOnce();
    });

    it("閉じた列を開くと、1回知らせる", async () => {
      // Given
      viewport.setWide(true);
      const user = userEvent.setup();
      const onOpen = vi.fn();
      render(<PanelWithFrame onOpen={onOpen} />, { wrapper: IntlTestProvider });
      const railMenu = await closeRail(user);

      // When
      await user.click(railMenu);

      // Then
      expect(onOpen).toHaveBeenCalledOnce();
    });

    it.each<[string, (user: User) => Promise<void> | void]>([
      ["閉じるボタン", (user) => user.click(drawerCloseButton())],
      ["背景", (user) => user.click(drawerBackdrop())],
      ["Esc", (user) => user.keyboard("{Escape}")],
      [
        "左へのスワイプ",
        () => {
          drag(drawerPanel(), 180, 80);
          fireEvent.touchEnd(drawerPanel(), {
            changedTouches: [{ clientX: 80, clientY: 100 }],
          });
        },
      ],
    ])("ドロワーを%sで閉じても、知らせない", async (_name, close) => {
      // Given
      const user = userEvent.setup();
      const onOpen = vi.fn();
      render(<PanelWithFrame onOpen={onOpen} />, { wrapper: IntlTestProvider });
      await openDrawer(user);
      onOpen.mockClear();

      // When
      await close(user);

      // Then
      expect(drawerBackdrop()).toHaveStyle({ opacity: "0" });
      expect(onOpen).not.toHaveBeenCalled();
    });

    it("列を閉じても、知らせない", async () => {
      // Given
      viewport.setWide(true);
      const user = userEvent.setup();
      const onOpen = vi.fn();
      render(<PanelWithFrame onOpen={onOpen} />, { wrapper: IntlTestProvider });

      // When
      await user.click(railCloseButton());

      // Then
      expect(onOpen).not.toHaveBeenCalled();
    });
  });

  describe("設定の項目", () => {
    function settingsLinks() {
      return screen.getAllByRole("link", {
        name: navigationText("leftPanelSettings"),
      });
    }

    it("押すと、既定の動作(ページの移動)を止めて、設定を開く操作を呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const onOpen = vi.fn();
      const defaultPrevented = vi.fn((event: Event) => event.defaultPrevented);
      render(<PanelWithFrame onOpenSettings={onOpen} />, {
        wrapper: IntlTestProvider,
      });
      // イベントが伝わりきった後の既定の動作の停止を、ドキュメントで受けて確かめる。
      document.addEventListener("click", defaultPrevented);

      // When
      await user.click(settingsLinks()[0]);

      // Then
      document.removeEventListener("click", defaultPrevented);
      expect(onOpen).toHaveBeenCalledOnce();
      expect(defaultPrevented).toHaveReturnedWith(true);
    });

    it("ドロワーの展開中に押すと、ドロワーが閉じ、設定を開く操作を呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const onOpen = vi.fn();
      render(<PanelWithFrame onOpenSettings={onOpen} />, {
        wrapper: IntlTestProvider,
      });
      await user.click(openMenuButton());

      // When
      await user.click(drawerLink("leftPanelSettings"));

      // Then
      expect(drawerBackdrop()).toHaveStyle({ opacity: "0" });
      expect(onOpen).toHaveBeenCalledOnce();
    });
  });
});

describe("LeftPanel 事前描画", () => {
  it("サーバーでの事前描画では、幅の判定に触れずに本文を描く", () => {
    // Given

    // When
    const html = renderToString(
      <IntlTestProvider>
        <PanelWithFrame />
      </IntlTestProvider>,
    );

    // Then
    expect(html).toContain("本文");
  });
});
