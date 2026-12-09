import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { BlockingConfirmDialog } from "@/components/ui/confirm-dialog";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { SettingsView } from "../domain/settings-location";
import { SettingsPanel } from "./settings-panel";

const settingsText = translatorFor("settings");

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
    it("分類アイコンは装飾として隠され、分類の名前は文字だけになる", () => {
      // Given
      // When
      setup();

      // Then
      const category = categoryLink();
      expect(category).toHaveAccessibleName(settingsText("accountTitle"));
      expect(category.querySelector("svg")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
    });

    it("閉じているとき、何も描かない", () => {
      // Given
      // When
      setup({ view: null });

      // Then
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it.each(ALL_VIEWS)(
      "%sの表示で開くと、名前「設定」の対話の領域に、閉じる操作と分類の一覧(「アカウント」と「お知らせ」)を表示する",
      (view) => {
        // Given
        // When
        setup({ view });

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
      },
    );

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

    it("開いているとき、渡された表示の中身を描く", () => {
      // Given
      // When
      setup({ view: "notices" });

      // Then
      expect(screen.getByText("表示の中身:notices")).toBeInTheDocument();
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

    it("閉じる操作で、閉じる操作を呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const { onClose } = setup();

      // When
      await user.click(closeButton());

      // Then
      expect(onClose).toHaveBeenCalledOnce();
    });

    it("Escで、閉じる操作を呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const { onClose } = setup();

      // When
      await user.keyboard("{Escape}");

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

  describe("入れ子のダイアログ", () => {
    function NestedRow() {
      const [open, setOpen] = useState(true);
      return (
        <BlockingConfirmDialog
          open={open}
          onOpenChange={setOpen}
          description="確認の説明"
          onConfirm={vi.fn()}
          busy={false}
          error={null}
          nested
        />
      );
    }

    it("確認のダイアログが開いているとき、Escで確認のダイアログだけが閉じ、パネルの閉じる操作は呼ばれない", async () => {
      // Given
      const user = userEvent.setup();
      const { onClose } = setup({ children: <NestedRow /> });

      // When
      await user.keyboard("{Escape}");

      // Then
      expect(screen.queryByText("確認の説明")).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      expect(panel()).toBeInTheDocument();
    });

    it("確認のダイアログが開いているとき、外側の押下で確認のダイアログだけが閉じ、パネルの閉じる操作は呼ばれない", async () => {
      // Given
      const user = userEvent.setup();
      const { onClose } = setup({ children: <NestedRow /> });

      // When
      await user.click(backdrop());

      // Then
      expect(screen.queryByText("確認の説明")).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
    });
  });
});
