import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ScreenFrame, SettingsPanel, type SettingsView } from ".";
import { ScreenMenuProvider } from "./screen-frame";

const settingsText = translatorFor("settings");

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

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
  "user-name",
  "delete-account",
  "notices",
  "legal",
  "contact",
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

    it("開くと、名前「設定」の対話の領域に、閉じる操作と分類の一覧(「アカウント」「お知らせ」「規約」「お問い合わせ」)を表示する", () => {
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
        settingsText("legalTitle"),
        settingsText("contactTitle"),
      ]);
    });

    it.each(ALL_VIEWS)(
      "%sの表示では、その分類だけが現在の分類としてaria-current=pageを持つ",
      (view) => {
        // Given
        const current =
          view === "notices"
            ? "noticesTitle"
            : view === "legal"
              ? "legalTitle"
              : view === "contact"
                ? "contactTitle"
                : "accountTitle";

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

    it.each([
      [settingsText("noticesTitle"), "notices"],
      [settingsText("legalTitle"), "legal"],
      [settingsText("contactTitle"), "contact"],
    ] as const)(
      "分類「%s」を選ぶと、%sの表示で移る操作を呼ぶ",
      async (title, view) => {
        // Given
        const user = userEvent.setup();
        const { onMove } = setup({ view: "account" });

        // When
        await user.click(screen.getByRole("link", { name: title }));

        // Then
        expect(onMove).toHaveBeenCalledExactlyOnceWith(view);
      },
    );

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

  describe("中身の画面のヘッダー", () => {
    it("レフトパネルの本文の中に描いても、レフトパネルを開く操作を出さない", () => {
      // Given
      const panel = (
        <SettingsPanel view="user-name" onMove={vi.fn()} onClose={vi.fn()}>
          <ScreenFrame title="項目">中身</ScreenFrame>
        </SettingsPanel>
      );

      // When
      render(
        <ScreenMenuProvider menu={<button type="button">メニュー</button>}>
          {panel}
        </ScreenMenuProvider>,
        { wrapper: IntlTestProvider },
      );

      // Then
      expect(screen.getByRole("heading", { name: "項目" })).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "メニュー", hidden: true }),
      ).toBeNull();
    });
  });
});
