import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { NameFirst, NameRequired, NameSetupDialog } from "./name-setup-dialog";
import { ProfileProvider } from "./profile-context";
import { createProfileRig, PROFILE_FAILED } from "./profile-test-helpers";

const t = translatorFor("profile");
const sharedText = translatorFor("shared");

const settle = () => act(async () => {});
const input = () => screen.getByRole("textbox", { name: t("userName") });
const submit = () => screen.getByRole("button", { name: t("setupSubmit") });

async function typeAndSubmit(name: string) {
  const user = userEvent.setup();
  if (name !== "") await user.type(input(), name);
  await user.click(submit());
  await settle();
}

describe("ProfileProviderの外", () => {
  it("ユーザー名の手続きを渡していなければ、描けない", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const draw = () =>
      render(<NameRequired description="理由">中身</NameRequired>, {
        wrapper: IntlTestProvider,
      });

    // Then
    expect(draw).toThrow("ProfileProvider");
  });
});

describe("事前描画", () => {
  it("端末の写しを読めないサーバー側の描画では、名前を確かめていない状態として、何も描かない", () => {
    // Given
    const rig = createProfileRig("佐藤", "佐藤");

    // When
    const html = renderToString(
      <IntlTestProvider>
        <ProfileProvider profile={rig.profile}>
          <NameFirst description="理由" onCancel={() => {}}>
            <p>目的の内容</p>
          </NameFirst>
        </ProfileProvider>
      </IntlTestProvider>,
    );

    // Then
    expect(html).toBe("");
  });
});

describe("NameSetupDialog", () => {
  function show(rig = createProfileRig(null)) {
    const onOpenChange = vi.fn();
    render(
      <ProfileProvider profile={rig.profile}>
        <NameSetupDialog open onOpenChange={onOpenChange} description="理由" />
      </ProfileProvider>,
      { wrapper: IntlTestProvider },
    );
    return { ...rig, onOpenChange };
  }

  it("渡した理由を示して、空の入力欄と「設定」を出す", () => {
    // Given

    // When
    show();

    // Then
    expect(
      screen.getByRole("dialog", { name: t("setupTitle") }),
    ).toHaveTextContent("理由");
    expect(input()).toHaveValue("");
    expect(submit()).toBeEnabled();
  });

  it("名前を保存して閉じる", async () => {
    // Given
    const dialog = show();

    // When
    await typeAndSubmit("鈴木");

    // Then
    expect(dialog.update).toHaveBeenCalledTimes(1);
    expect(dialog.update.mock.calls[0]?.[0].values).toEqual({ name: "鈴木" });
    expect(dialog.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it.each([
    ["空", ""],
    ["空白だけ", "   "],
  ])("%sの名前は送らず、閉じず、入力を求める", async (_name, value) => {
    // Given
    const dialog = show();

    // When
    await typeAndSubmit(value);

    // Then
    expect(dialog.update).not.toHaveBeenCalled();
    expect(dialog.onOpenChange).not.toHaveBeenCalled();
    expect(input()).toHaveAccessibleDescription(t("required"));
  });

  it("保存の応答を待つ間は、送り直せず、閉じない", async () => {
    // Given
    const user = userEvent.setup();
    const dialog = show();
    dialog.update.mockReturnValue(new Promise<never>(() => {}));
    await typeAndSubmit("鈴木");

    // When
    await user.click(submit());
    await user.keyboard("{Escape}");

    // Then
    expect(submit()).toBeDisabled();
    expect(dialog.update).toHaveBeenCalledTimes(1);
    expect(dialog.onOpenChange).not.toHaveBeenCalled();
  });

  it.each([
    ["error", "failed"],
    ["offline", "offline"],
  ] as const)(
    "保存が%sなら、閉じずに入力と理由を保ち、もう一度送れる",
    async (status, message) => {
      // Given
      const dialog = show();
      if (status === "error") {
        dialog.update.mockResolvedValue(PROFILE_FAILED);
      } else {
        dialog.update.mockImplementation(dialog.offlineReply);
      }

      // When
      await typeAndSubmit("鈴木");

      // Then
      expect(input()).toHaveValue("鈴木");
      expect(input()).toHaveAccessibleDescription(t(message));
      expect(submit()).toBeEnabled();
      expect(dialog.onOpenChange).not.toHaveBeenCalled();
    },
  );

  it("Escは、保存せずに閉じる", async () => {
    // Given
    const dialog = show();
    await userEvent.type(input(), "鈴木");

    // When
    await userEvent.keyboard("{Escape}");

    // Then
    expect(dialog.update).not.toHaveBeenCalled();
    expect(dialog.onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });
});

describe("NameRequired", () => {
  async function show(
    rig = createProfileRig(null),
    options: { wait?: boolean } = {},
  ) {
    const mounted = vi.fn();
    function Purpose() {
      mounted();
      return <p>目的の内容</p>;
    }
    render(
      <ProfileProvider profile={rig.profile}>
        <NameRequired description="理由">
          <Purpose />
        </NameRequired>
      </ProfileProvider>,
      { wrapper: IntlTestProvider },
    );
    if (options.wait !== false) await settle();
    return { ...rig, mounted };
  }

  it("名前を決めた利用者には、内容をそのまま出す", async () => {
    // Given
    const rig = createProfileRig("佐藤");

    // When
    await show(rig);

    // Then
    expect(screen.getByText("目的の内容")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("端末に名前の写しがあれば、読み込みを待たずに内容を出し、裏で最新にする", async () => {
    // Given
    const rig = createProfileRig("鈴木", "佐藤");
    rig.select.mockReturnValue(new Promise<never>(() => {}));

    // When
    await show(rig, { wait: false });
    expect(screen.getByText("目的の内容")).toBeInTheDocument();
    await settle();

    // Then
    expect(screen.queryByRole("status")).toBeNull();
    expect(rig.select).toHaveBeenCalledTimes(1);
  });

  it("端末の写しが、名前を決めていないことを示せば、読み込みを待たずに名前の設定を出す", async () => {
    // Given
    const rig = createProfileRig("鈴木", null);
    rig.select.mockReturnValue(new Promise<never>(() => {}));

    // When
    await show(rig, { wait: false });

    // Then
    expect(input()).toHaveValue("");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("名前の読み取りの間は、読み込み中だけを出し、内容を描かない", async () => {
    // Given
    const rig = createProfileRig();
    rig.select.mockReturnValue(new Promise<never>(() => {}));

    // When
    const screenOf = await show(rig, { wait: false });

    // Then
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screenOf.mounted).not.toHaveBeenCalled();
  });

  it("名前を読めなければ、失敗と再試行を出して未設定の扱いにせず、読めたら進む", async () => {
    // Given
    const user = userEvent.setup();
    const rig = createProfileRig("佐藤");
    rig.select.mockResolvedValueOnce(PROFILE_FAILED as never);
    const screenOf = await show(rig);
    expect(screen.getByText(sharedText("fetchFailed"))).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screenOf.mounted).not.toHaveBeenCalled();

    // When
    await user.click(
      screen.getByRole("button", { name: sharedText("fetchRetry") }),
    );
    await settle();

    // Then
    expect(screen.getByText("目的の内容")).toBeInTheDocument();
  });

  it("端末に写しが無いままオフラインで読めなければ、オフラインを示し、回線が戻ったら読み直して進む", async () => {
    // Given
    const rig = createProfileRig("佐藤");
    rig.connectivity.goOffline();
    await show(rig);
    expect(screen.getByText(sharedText("offline"))).toBeInTheDocument();

    // When
    rig.connectivity.goOnline();
    await settle();

    // Then
    expect(screen.getByText("目的の内容")).toBeInTheDocument();
  });

  it("名前が未設定なら、内容の代わりに名前の設定を出し、保存に成功してから内容を出す", async () => {
    // Given
    const screenOf = await show();
    expect(screen.getByText("理由")).toBeInTheDocument();
    expect(input()).toHaveValue("");
    expect(screenOf.mounted).not.toHaveBeenCalled();

    // When
    await typeAndSubmit("鈴木");

    // Then
    expect(screenOf.update).toHaveBeenCalledTimes(1);
    expect(screen.getByText("目的の内容")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it.each([
    ["空白だけの名前", "   ", "required", 0],
    ["保存の失敗", "鈴木", "failed", 1],
  ] as const)(
    "%sは、入力と理由を保ち、内容を出さない",
    async (_name, value, message, sent) => {
      // Given
      const rig = createProfileRig(null);
      rig.update.mockResolvedValue(PROFILE_FAILED);
      const screenOf = await show(rig);

      // When
      await typeAndSubmit(value);

      // Then
      expect(input()).toHaveValue(value);
      expect(input()).toHaveAccessibleDescription(t(message));
      expect(rig.update).toHaveBeenCalledTimes(sent);
      expect(screenOf.mounted).not.toHaveBeenCalled();
    },
  );
});

describe("NameFirst", () => {
  async function show(
    rig = createProfileRig(null),
    options: { wait?: boolean } = {},
  ) {
    const onCancel = vi.fn();
    render(
      <ProfileProvider profile={rig.profile}>
        <NameFirst description="理由" onCancel={onCancel}>
          <p>目的の内容</p>
        </NameFirst>
      </ProfileProvider>,
      { wrapper: IntlTestProvider },
    );
    if (options.wait !== false) await settle();
    return { ...rig, onCancel };
  }

  it("名前を決めた利用者には、名前の設定を出さず、内容をそのまま出す", async () => {
    // Given
    const rig = createProfileRig("佐藤");

    // When
    await show(rig);

    // Then
    expect(screen.getByText("目的の内容")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("端末に名前の写しがあれば、待たずに内容を出す", async () => {
    // Given
    const rig = createProfileRig("鈴木", "佐藤");
    rig.select.mockReturnValue(new Promise<never>(() => {}));

    // When
    await show(rig, { wait: false });

    // Then
    expect(screen.getByText("目的の内容")).toBeInTheDocument();
  });

  it("名前の読み取りの間は、何も出さない", async () => {
    // Given
    const rig = createProfileRig();
    rig.select.mockReturnValue(new Promise<never>(() => {}));

    // When
    await show(rig, { wait: false });

    // Then
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("目的の内容")).toBeNull();
  });

  it("名前を読めなければ、失敗と再試行を出して内容を出さず、Escで取り消す", async () => {
    // Given
    const user = userEvent.setup();
    const rig = createProfileRig("佐藤");
    rig.select.mockResolvedValueOnce(PROFILE_FAILED as never);
    const shown = await show(rig);
    expect(screen.getByText(sharedText("fetchFailed"))).toBeInTheDocument();
    expect(screen.queryByText("目的の内容")).toBeNull();

    // When
    await user.keyboard("{Escape}");

    // Then
    expect(shown.onCancel).toHaveBeenCalledTimes(1);
  });

  it("名前が未設定なら名前の設定を先に出し、決めると内容を出し、取り消しにはならない", async () => {
    // Given
    const shown = await show();
    expect(screen.getByText("理由")).toBeInTheDocument();
    expect(screen.queryByText("目的の内容")).toBeNull();

    // When
    await typeAndSubmit("鈴木");

    // Then
    expect(screen.getByText("目的の内容")).toBeInTheDocument();
    expect(shown.onCancel).not.toHaveBeenCalled();
  });

  it("名前を決めずに閉じると、取り消す", async () => {
    // Given
    const shown = await show();

    // When
    await userEvent.keyboard("{Escape}");

    // Then
    expect(shown.onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("目的の内容")).toBeNull();
  });
});
