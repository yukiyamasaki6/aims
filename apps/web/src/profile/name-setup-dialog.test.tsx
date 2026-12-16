import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { NameFirst } from "./name-setup-dialog";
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

  describe("名前を決める", () => {
    it("渡した理由を示して、空の入力欄と「設定」を出す", async () => {
      // Given

      // When
      await show();

      // Then
      expect(
        screen.getByRole("dialog", { name: t("setupTitle") }),
      ).toHaveTextContent("理由");
      expect(input()).toHaveValue("");
      expect(submit()).toBeEnabled();
    });

    it.each([
      ["空", ""],
      ["空白だけ", "   "],
    ])("%sの名前は送らず、入力を求める", async (_name, value) => {
      // Given
      const shown = await show();

      // When
      await typeAndSubmit(value);

      // Then
      expect(shown.update).not.toHaveBeenCalled();
      expect(input()).toHaveAccessibleDescription(t("required"));
    });

    it.each([
      ["error", "failed"],
      ["offline", "offline"],
    ] as const)("保存が%sなら、その理由を示す", async (status, message) => {
      // Given
      const shown = await show();
      if (status === "error") {
        shown.update.mockResolvedValue(PROFILE_FAILED);
      } else {
        shown.update.mockImplementation(shown.offlineReply);
      }

      // When
      await typeAndSubmit("鈴木");

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(t(message));
    });
  });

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

  it("端末に名前の写しがあれば、裏での読み直しに失敗しても、失敗を出さず内容を出す", async () => {
    // Given
    const rig = createProfileRig("佐藤", "佐藤");
    rig.select.mockResolvedValueOnce(PROFILE_FAILED as never);

    // When
    await show(rig);

    // Then
    expect(screen.getByText("目的の内容")).toBeInTheDocument();
    expect(screen.queryByText(sharedText("fetchFailed"))).toBeNull();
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

  it("名前を読めなければ、失敗と再試行を出して内容を出さず、再試行で読めると内容を出す", async () => {
    // Given
    const user = userEvent.setup();
    const rig = createProfileRig("佐藤");
    rig.select.mockResolvedValueOnce(PROFILE_FAILED as never);
    await show(rig);
    expect(screen.getByText(sharedText("fetchFailed"))).toBeInTheDocument();
    expect(screen.queryByText("目的の内容")).toBeNull();

    // When
    await user.click(
      screen.getByRole("button", { name: sharedText("fetchRetry") }),
    );
    await settle();

    // Then
    expect(screen.getByText("目的の内容")).toBeInTheDocument();
  });

  it("名前を読めずに通信できなくなった後、通信が戻ると、再試行を押さずに読み直して内容を出す", async () => {
    // Given
    const rig = createProfileRig("佐藤");
    rig.select.mockImplementationOnce(rig.offlineReply as never);
    await show(rig);
    expect(screen.getByText(sharedText("offline"))).toBeInTheDocument();

    // When
    await act(async () => rig.connectivity.goOnline());
    await settle();

    // Then
    expect(screen.getByText("目的の内容")).toBeInTheDocument();
  });

  it("名前を読めないときにEscで閉じると、取り消す", async () => {
    // Given
    const rig = createProfileRig("佐藤");
    rig.select.mockResolvedValueOnce(PROFILE_FAILED as never);
    const shown = await show(rig);

    // When
    await userEvent.keyboard("{Escape}");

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
    expect(shown.update.mock.calls[0]?.[0].values).toEqual({ name: "鈴木" });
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
