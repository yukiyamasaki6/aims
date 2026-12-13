import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { EditableName, NameEditDialog } from ".";

const sharedText = translatorFor("shared");

type Props = ComponentProps<typeof NameEditDialog>;
type Save = Props["onSave"];

function show(overrides: Partial<Props> = {}) {
  const onSave = vi.fn<Save>(overrides.onSave ?? (() => null));
  const onOpenChange = vi.fn();
  const props: Props = {
    open: true,
    onOpenChange,
    title: "名前を編集",
    label: "名前の入力",
    value: "佐藤",
    ...overrides,
    onSave,
  };
  const rendered = render(<NameEditDialog {...props} />, {
    wrapper: IntlTestProvider,
  });
  return {
    onSave,
    onOpenChange,
    update: (next: Partial<Props>) =>
      rendered.rerender(<NameEditDialog {...props} {...next} />),
  };
}

// ダイアログの背景。見た目のクラスでなく、base-uiのBackdropが付ける属性で探す。
const backdrop = () =>
  document.querySelector('[role="presentation"][data-open]') as Element;

const input = () => screen.getByRole("textbox", { name: "名前の入力" });
const save = () => screen.getByRole("button", { name: sharedText("nameSave") });

async function replace(value: string) {
  const user = userEvent.setup();
  await user.clear(input());
  if (value !== "") await user.type(input(), value);
}

const submit = () => act(async () => void fireEvent.click(save()));

describe("NameEditDialog", () => {
  it("現在の名前を入力欄の初期値にする", () => {
    // Given

    // When
    show();

    // Then
    expect(screen.getByRole("dialog", { name: "名前を編集" })).toBeVisible();
    expect(input()).toHaveValue("佐藤");
  });

  it.each([
    ["「確定」", () => userEvent.click(save())],
    ["Enter", () => userEvent.type(input(), "{Enter}")],
  ])("%sで、入力した名前を1回保存して閉じる", async (_name, confirm) => {
    // Given
    const dialog = show();
    await replace("鈴木");

    // When
    await confirm();

    // Then
    expect(dialog.onSave).toHaveBeenCalledExactlyOnceWith("鈴木");
    expect(dialog.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it.each([
    ["Esc", () => userEvent.keyboard("{Escape}")],
    ["背景", () => userEvent.click(backdrop())],
  ])("%sは、保存せずに閉じる", async (_name, close) => {
    // Given
    const dialog = show();
    await replace("鈴木");

    // When
    await close();

    // Then
    expect(dialog.onSave).not.toHaveBeenCalled();
    expect(dialog.onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });

  it("開いたときと同じ名前の確定は、送らずに閉じる", async () => {
    // Given
    const dialog = show();

    // When
    await submit();

    // Then
    expect(dialog.onSave).not.toHaveBeenCalled();
    expect(dialog.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("開いている間に外の名前が変わっても、入力は変えず、無変更の確定は送らない", async () => {
    // Given
    const dialog = show();
    dialog.update({ value: "田中" });
    expect(input()).toHaveValue("佐藤");

    // When
    await submit();

    // Then
    expect(dialog.onSave).not.toHaveBeenCalled();
    expect(dialog.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("上限を超える長さは入力できない", async () => {
    // Given
    const user = userEvent.setup();
    show({ value: "", maxLength: 10 });

    // When
    await user.type(input(), "あ".repeat(20));

    // Then
    expect(input()).toHaveValue("あ".repeat(10));
  });

  it("送らない入力は、理由を示して送らず、閉じない", async () => {
    // Given
    const dialog = show({
      validate: (name) => (name === "" ? "名前が要ります" : null),
    });
    await replace("");

    // When
    await submit();

    // Then
    expect(dialog.onSave).not.toHaveBeenCalled();
    expect(dialog.onOpenChange).not.toHaveBeenCalled();
    expect(input()).toHaveAccessibleDescription("名前が要ります");
    expect(input()).toBeInvalid();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("保存の応答を待つ間は、送り直せず、Escでも閉じない", async () => {
    // Given
    const user = userEvent.setup();
    const dialog = show({ onSave: () => new Promise<never>(() => {}) });
    await replace("鈴木");
    await submit();

    // When
    await user.type(input(), "{Enter}");
    await user.keyboard("{Escape}");

    // Then
    expect(save()).toBeDisabled();
    expect(dialog.onSave).toHaveBeenCalledTimes(1);
    expect(dialog.onOpenChange).not.toHaveBeenCalled();
  });

  it("保存に失敗したら、閉じずに入力と理由を保ち、もう一度送れる", async () => {
    // Given
    const dialog = show({ onSave: async () => "保存できませんでした" });
    await replace("鈴木");

    // When
    await submit();

    // Then
    expect(input()).toHaveValue("鈴木");
    expect(screen.getByRole("alert")).toHaveTextContent("保存できませんでした");
    expect(input()).not.toHaveAccessibleDescription();
    expect(input()).not.toBeInvalid();
    expect(save()).toBeEnabled();
    expect(dialog.onOpenChange).not.toHaveBeenCalled();
  });
});

describe("EditableName", () => {
  const showName = (value: string) =>
    render(
      <EditableName
        title="名前を編集"
        label="名前の入力"
        placeholder="未設定"
        value={value}
        onSave={() => null}
      />,
      { wrapper: IntlTestProvider },
    );

  it.each([
    ["名前があれば、その名前", "佐藤", "佐藤"],
    ["名前が空なら、代わりの文字", "", "未設定"],
  ])(
    "%sのボタンを出し、押すと現在の名前の編集を開く",
    async (_n, value, shown) => {
      // Given
      const user = userEvent.setup();
      showName(value);
      expect(screen.queryByRole("dialog")).toBeNull();

      // When
      await user.click(screen.getByRole("button", { name: shown }));

      // Then
      expect(screen.getByRole("dialog", { name: "名前を編集" })).toBeVisible();
      expect(input()).toHaveValue(value);
    },
  );

  it("保存に成功して閉じた後に開き直すと、Escで閉じられる", async () => {
    // Given
    const user = userEvent.setup();
    render(
      <EditableName
        title="名前を編集"
        label="名前の入力"
        placeholder="未設定"
        value="佐藤"
        onSave={() => null}
      />,
      { wrapper: IntlTestProvider },
    );
    await user.click(screen.getByRole("button", { name: /佐藤/ }));
    await replace("鈴木");
    await submit();
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    await user.click(screen.getByRole("button", { name: /佐藤/ }));

    // When
    await user.keyboard("{Escape}");

    // Then
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
  });
});
