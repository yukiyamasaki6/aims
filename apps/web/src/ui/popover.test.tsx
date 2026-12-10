import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HeaderPanel,
  HeaderPanelScrollArea,
  Popover,
  PopoverListContent,
  PopoverTitle,
  PopoverTrigger,
} from ".";

afterEach(() => {
  vi.restoreAllMocks();
});

function focusSpy() {
  return vi.spyOn(HTMLElement.prototype, "focus");
}

// パネルの中の要素へフォーカスを移した呼び出しのうち、スクロールを止めずに移したもの。
function scrollingFocuses(spy: ReturnType<typeof focusSpy>) {
  const panel = screen.getByRole("dialog");
  return spy.mock.calls.filter(
    ([options], index) =>
      panel.contains(spy.mock.contexts[index] as Node) &&
      options?.preventScroll !== true,
  );
}

function setupHeaderPanel() {
  const user = userEvent.setup();
  const onOutside = vi.fn();
  render(
    <>
      <button type="button" onClick={onOutside}>
        空のマス
      </button>
      <Popover>
        <PopoverTrigger>保存</PopoverTrigger>
        <HeaderPanel>
          <PopoverTitle>プリセットとして保存</PopoverTitle>
          <HeaderPanelScrollArea>
            <p>構成の内容</p>
          </HeaderPanelScrollArea>
          <input aria-label="プリセット名" />
        </HeaderPanel>
      </Popover>
    </>,
  );
  return { user, onOutside };
}

const headerTrigger = () => screen.getByRole("button", { name: "保存" });

describe("HeaderPanel", () => {
  describe("表示", () => {
    it("開くと、見出しを名前に持つパネルに、スクロールする部分の中身を出す", async () => {
      // Given
      const { user } = setupHeaderPanel();

      // When
      await user.click(headerTrigger());

      // Then
      const panel = await screen.findByRole("dialog", {
        name: "プリセットとして保存",
      });
      expect(panel).toHaveTextContent("構成の内容");
    });
  });

  describe("開いた直後のフォーカス", () => {
    it("先頭に入力欄があっても、入力欄でなくパネルがフォーカスを持ち、スクロールの位置を動かさない", async () => {
      // Given
      const { user } = setupHeaderPanel();
      const spy = focusSpy();

      // When
      await user.click(headerTrigger());

      // Then
      const panel = await screen.findByRole("dialog");
      await waitFor(() => expect(document.activeElement).toBe(panel));
      expect(screen.getByLabelText("プリセット名")).not.toHaveFocus();
      expect(scrollingFocuses(spy)).toEqual([]);
    });

    it("利用者が入力欄を押すと、入力欄にフォーカスが移る", async () => {
      // Given
      const { user } = setupHeaderPanel();
      await user.click(headerTrigger());
      const input = await screen.findByLabelText("プリセット名");

      // When
      await user.click(input);

      // Then
      expect(input).toHaveFocus();
    });
  });

  describe("パネルの外の押下", () => {
    it("開いたまま外の操作を1回押すと、その操作が行われ、パネルは閉じる", async () => {
      // Given
      const { user, onOutside } = setupHeaderPanel();
      await user.click(headerTrigger());
      await screen.findByRole("dialog");
      // jsdomは周りの押下の吸収を再現しないため、modalが付けるスクロールの固定がないことで、周りを妨げないことを確かめる。
      const scrollLocked = document.body.style.overflowY === "hidden";

      // When
      await user.click(screen.getByRole("button", { name: "空のマス" }));

      // Then
      expect(scrollLocked).toBe(false);
      expect(onOutside).toHaveBeenCalledOnce();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });
  });
});

describe("PopoverListContent", () => {
  function setupList() {
    const user = userEvent.setup();
    const onOutside = vi.fn();
    render(
      <>
        <Popover>
          <PopoverTrigger>ユーザー</PopoverTrigger>
          <PopoverListContent>
            <label>
              <input type="checkbox" />
              佐藤
            </label>
          </PopoverListContent>
        </Popover>
        <button type="button" onClick={onOutside}>
          検索
        </button>
      </>,
    );
    return { user, onOutside };
  }

  it("開くと、渡した中身の一覧を出す", async () => {
    // Given
    const { user } = setupList();

    // When
    await user.click(screen.getByRole("button", { name: "ユーザー" }));

    // Then
    expect(
      await screen.findByRole("checkbox", { name: "佐藤" }),
    ).toBeInTheDocument();
  });

  it("開いたまま外の操作を1回押すと、その操作が行われ、一覧は閉じる", async () => {
    // Given
    const { user, onOutside } = setupList();
    await user.click(screen.getByRole("button", { name: "ユーザー" }));
    await screen.findByRole("checkbox", { name: "佐藤" });

    // When
    await user.click(screen.getByRole("button", { name: "検索" }));

    // Then
    expect(onOutside).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(screen.queryByRole("checkbox", { name: "佐藤" })).toBeNull(),
    );
  });
});
