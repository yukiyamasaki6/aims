import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { SETTINGS_ACCOUNT_HASH, SETTINGS_NOTICES_HASH } from "@/routes";
import {
  LeftPanel,
  SettingsPanel,
  type SettingsView,
  useSettingsRoute,
} from ".";
import { installFakeViewport } from "./fake-viewport-test-helpers";

const settingsText = translatorFor("settings");
const navigationText = translatorFor("navigation");

vi.mock("next/navigation", () => ({ usePathname: () => "/rounds" }));

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

// 実行中の操作を持つ項目の代役。押すと、終わらない処理を始めて実行中を示す。
function BusyProbe() {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" disabled={busy} onClick={() => setBusy(true)}>
      {busy ? "実行中" : "実行"}
    </button>
  );
}

// 表示の中身の代役。入力欄を持つ。
function ContentProbe({ view }: { view: string }) {
  return (
    <div>
      <p>表示の中身:{view}</p>
      <input aria-label="入力" />
    </div>
  );
}

function setup(props: Partial<ComponentProps<typeof SettingsPanel>> = {}) {
  const onMove = vi.fn();
  const onClose = vi.fn();
  const view = props.view === undefined ? "account" : props.view;
  const rendered = render(
    <SettingsPanel view={view} onMove={onMove} onClose={onClose} {...props}>
      {props.children ?? <ContentProbe view={String(view)} />}
    </SettingsPanel>,
    { wrapper: IntlTestProvider },
  );
  return { onMove, onClose, ...rendered };
}

function panel() {
  return screen.getByRole("dialog", { name: settingsText("title") });
}

function closeButton() {
  return screen.getByRole("button", { name: settingsText("close") });
}

function categoryLink() {
  return screen.getByRole("link", {
    name: settingsText("accountTitle"),
  });
}

// base-uiのBackdrop。ダイアログの外側の押下の先。
function backdrop() {
  const backdrops = document.querySelectorAll(
    '[role="presentation"][data-open]',
  );
  return backdrops[backdrops.length - 1];
}

const ALL_VIEWS: SettingsView[] = [
  "account",
  "email",
  "delete-account",
  "notices",
];

describe("SettingsPanel", () => {
  describe("表示", () => {
    it("閉じているとき、何も描かない", () => {
      // Given
      // When
      setup({ view: null });

      // Then
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("開くと、名前「設定」の対話の領域に、閉じる操作と分類の一覧(「アカウント」と「お知らせ」)を表示する", () => {
      // Given
      // When
      setup({ view: "account" });

      // Then
      expect(
        within(panel()).getByRole("button", { name: settingsText("close") }),
      ).toBeInTheDocument();
      const links = within(panel())
        .getAllByRole("link")
        .filter((link) => link.closest("nav"));
      expect(links.map((link) => link.textContent)).toEqual([
        settingsText("accountTitle"),
        settingsText("noticesTitle"),
      ]);
    });

    it.each(ALL_VIEWS)(
      "%sの表示では、その分類だけが現在の分類としてaria-current=pageを持つ",
      (view) => {
        // Given
        const current = view === "notices" ? "noticesTitle" : "accountTitle";

        // When
        setup({ view });

        // Then
        const pages = within(panel())
          .getAllByRole("link")
          .filter((link) => link.getAttribute("aria-current") === "page");
        expect(pages.map((link) => link.textContent)).toEqual([
          settingsText(current),
        ]);
      },
    );

    it("開いた直後は、中身の入力欄へフォーカスを移さず、パネル自身がフォーカスを持つ", () => {
      // Given
      // When
      setup({ view: "account" });

      // Then
      expect(document.activeElement).toBe(panel());
    });

    it("表示が変わると、中身を作り直し、入力を持ち越さない", async () => {
      // Given
      const user = userEvent.setup();
      const { rerender, onMove, onClose } = setup({ view: "email" });
      await user.type(screen.getByLabelText("入力"), "入力済み");

      // When
      rerender(
        <SettingsPanel view="delete-account" onMove={onMove} onClose={onClose}>
          <ContentProbe view="delete-account" />
        </SettingsPanel>,
      );

      // Then
      expect(screen.getByText("表示の中身:delete-account")).toBeInTheDocument();
      expect(screen.getByLabelText("入力")).toHaveValue("");
    });
  });

  describe("操作", () => {
    it("分類を選ぶと、分類の表示で移る操作を呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const { onMove } = setup({ view: "email" });

      // When
      await user.click(categoryLink());

      // Then
      expect(onMove).toHaveBeenCalledExactlyOnceWith("account");
    });

    it("分類「お知らせ」を選ぶと、その表示で移る操作を呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const { onMove } = setup({ view: "account" });

      // When
      await user.click(
        screen.getByRole("link", { name: settingsText("noticesTitle") }),
      );

      // Then
      expect(onMove).toHaveBeenCalledExactlyOnceWith("notices");
    });

    it("項目の処理が実行中でも、閉じる操作と分類の切り替えを受け付ける", async () => {
      // Given
      const user = userEvent.setup();
      const { onMove, onClose } = setup({
        view: "email",
        children: <BusyProbe />,
      });
      await user.click(screen.getByRole("button", { name: "実行" }));
      expect(screen.getByRole("button", { name: "実行中" })).toBeDisabled();

      // When
      await user.click(
        screen.getByRole("link", { name: settingsText("noticesTitle") }),
      );
      await user.click(closeButton());

      // Then
      expect(onMove).toHaveBeenCalledExactlyOnceWith("notices");
      expect(onClose).toHaveBeenCalledOnce();
    });

    it("閉じる操作で、閉じる操作を呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const { onClose } = setup();

      // When
      await user.click(closeButton());

      // Then
      expect(onClose).toHaveBeenCalledOnce();
    });

    // 外側の押下は幅768px以上の挙動で、jsdomは配置を持たないため、背景の要素の押下で確かめる。
    it("外側(背景)の押下で、閉じる操作を呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const { onClose } = setup();

      // When
      await user.click(backdrop());

      // Then
      expect(onClose).toHaveBeenCalledOnce();
    });
  });

  // 入口の結線(左のパネルの設定の項目、経路の操作、パネル)と同じ形で組み、画面を通す試験が頼る名前とハッシュを確かめる。
  describe("左のパネルと経路の操作との組み合わせ", () => {
    function MainFrame() {
      const route = useSettingsRoute();
      return (
        <>
          <LeftPanel onOpenSettings={route.open}>
            <p>本文</p>
          </LeftPanel>
          <SettingsPanel
            view={route.view}
            onMove={route.move}
            onClose={route.close}
          >
            {route.view && <ContentProbe view={route.view} />}
          </SettingsPanel>
        </>
      );
    }

    it("左のパネルの設定の項目を押すと、名前「設定」のパネルが分類「アカウント」で開き、URLのハッシュがその分類になる", async () => {
      // Given
      const viewport = installFakeViewport({ wide: true });
      window.history.replaceState(null, "", "/rounds");
      const user = userEvent.setup();
      render(<MainFrame />, { wrapper: IntlTestProvider });

      // When
      await user.click(
        screen.getAllByRole("link", {
          name: navigationText("leftPanelSettings"),
        })[0],
      );

      // Then
      expect(panel()).toBeInTheDocument();
      expect(screen.getByText("表示の中身:account")).toBeInTheDocument();
      expect(window.location.href.endsWith(SETTINGS_ACCOUNT_HASH)).toBe(true);
      viewport.restore();
    });

    it("開いたパネルで分類を切り替えてから閉じると、ハッシュが外れて開く前の画面へ戻る", async () => {
      // Given
      const viewport = installFakeViewport({ wide: true });
      window.history.replaceState(null, "", "/rounds");
      const user = userEvent.setup();
      render(<MainFrame />, { wrapper: IntlTestProvider });
      await user.click(
        screen.getAllByRole("link", {
          name: navigationText("leftPanelSettings"),
        })[0],
      );
      await user.click(
        screen.getByRole("link", { name: settingsText("noticesTitle") }),
      );
      expect(window.location.hash).toBe(SETTINGS_NOTICES_HASH);

      // When
      await user.click(closeButton());

      // Then
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(window.location.hash).toBe("");
      expect(window.location.pathname).toBe("/rounds");
      viewport.restore();
    });
  });
});
