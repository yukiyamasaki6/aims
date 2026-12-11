import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from ".";

// backdropはroleやテキストを持たないため、DialogContentが付与するクラスで特定する。
function backdrops() {
  return document.querySelectorAll(".bg-black\\/40");
}

function focusSpy() {
  return vi.spyOn(HTMLElement.prototype, "focus");
}

// ダイアログの中の要素へフォーカスを移した呼び出しのうち、スクロールを止めずに移したもの。
function scrollingFocuses(spy: ReturnType<typeof focusSpy>) {
  const dialog = screen.getByRole("dialog");
  return spy.mock.calls.filter(
    ([options], index) =>
      dialog.contains(spy.mock.contexts[index] as Node) &&
      options?.preventScroll !== true,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DialogContent", () => {
  describe("表示", () => {
    it("見出しを渡すと、ダイアログの名前になる", () => {
      // Given

      // When
      render(
        <Dialog open>
          <DialogContent>
            <DialogTitle>距離を追加</DialogTitle>
          </DialogContent>
        </Dialog>,
      );

      // Then
      expect(
        screen.getByRole("dialog", { name: "距離を追加" }),
      ).toBeInTheDocument();
    });

    // Base UIは、他のDialog内から開かれたDialogのbackdropを既定では描画しない。
    describe("nested", () => {
      it("trueの場合、ネストしたダイアログでもbackdropを描画する", () => {
        // Given
        const nested = true;

        // When
        render(
          <Dialog open>
            <DialogContent>
              外側
              <Dialog open>
                <DialogContent nested={nested}>内側</DialogContent>
              </Dialog>
            </DialogContent>
          </Dialog>,
        );

        // Then
        expect(backdrops()).toHaveLength(2);
      });

      it("未指定の場合、ネストしたダイアログではbackdropを描画しない", () => {
        // Given
        // When
        render(
          <Dialog open>
            <DialogContent>
              外側
              <Dialog open>
                <DialogContent>内側</DialogContent>
              </Dialog>
            </DialogContent>
          </Dialog>,
        );

        // Then
        expect(backdrops()).toHaveLength(1);
      });
    });
  });
});

describe("DialogContent 初期フォーカス", () => {
  it("開いた直後に、遅れて奪われず、同期でポップアップがフォーカスを持つ", () => {
    // Given

    // When
    render(
      <Dialog open>
        <DialogContent>
          <input aria-label="名前" />
        </DialogContent>
      </Dialog>,
    );

    // Then
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
  });

  it("自動で開いても、スクロールの位置を動かさずにポップアップへフォーカスを移す", () => {
    // Given
    const spy = focusSpy();

    // When
    render(
      <Dialog open>
        <DialogContent>
          <input aria-label="名前" />
        </DialogContent>
      </Dialog>,
    );

    // Then
    expect(spy.mock.contexts).toContain(screen.getByRole("dialog"));
    expect(scrollingFocuses(spy)).toEqual([]);
  });

  it.each([
    {
      label: "押して",
      open: (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole("button", { name: "開く" })),
    },
    {
      label: "キーボードで",
      open: async (user: ReturnType<typeof userEvent.setup>) => {
        screen.getByRole("button", { name: "開く" }).focus();
        await user.keyboard("{Enter}");
      },
    },
  ])(
    "$label開いても、入力欄にフォーカスせず、スクロールの位置を動かさない",
    async ({ open }) => {
      // Given
      const user = userEvent.setup();
      render(
        <Dialog>
          <DialogTrigger>開く</DialogTrigger>
          <DialogContent>
            <input aria-label="名前" />
          </DialogContent>
        </Dialog>,
      );
      const spy = focusSpy();

      // When
      await open(user);

      // Then
      const dialog = await screen.findByRole("dialog");
      await waitFor(() => expect(document.activeElement).toBe(dialog));
      expect(screen.getByLabelText("名前")).not.toHaveFocus();
      expect(scrollingFocuses(spy)).toEqual([]);
    },
  );

  it("開いた後に利用者が入力欄を押すと、入力欄にフォーカスが移る", async () => {
    // Given
    const user = userEvent.setup();
    render(
      <Dialog open>
        <DialogContent>
          <input aria-label="名前" />
        </DialogContent>
      </Dialog>,
    );

    // When
    await user.click(screen.getByLabelText("名前"));

    // Then
    expect(screen.getByLabelText("名前")).toHaveFocus();
  });
});
