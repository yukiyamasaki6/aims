import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ProfileProvider } from "./profile-context";
import { createProfileRig, PROFILE_FAILED } from "./profile-test-helpers";
import { type Naming, useNaming } from "./use-naming";

const t = translatorFor("profile");

type Rig = ReturnType<typeof createProfileRig>;
type Result = Awaited<ReturnType<Naming["ensure"]>>;

// 手順を呼んで結果を記録し、ダイアログを描くだけの部品。
function Probe({ onResult }: { onResult: (result: Result) => void }) {
  const naming = useNaming({ description: "理由", submitLabel: "続ける" });
  return (
    <>
      <button type="button" onClick={() => void naming.ensure().then(onResult)}>
        実行
      </button>
      {naming.dialog}
    </>
  );
}

const settle = () => act(async () => {});
const input = () => screen.getByRole("textbox", { name: t("userName") });
const submit = () => screen.getByRole("button", { name: "続ける" });
const queryDialog = () => screen.queryByRole("dialog");
// ダイアログの背景。base-uiのBackdropが付ける属性で探す。
const backdrop = () =>
  document.querySelector('[role="presentation"][data-open]') as Element;

function draw(rig: Rig = createProfileRig(null)) {
  const onResult = vi.fn<(result: Result) => void>();
  const view = render(
    <ProfileProvider profile={rig.profile}>
      <Probe onResult={onResult} />
    </ProfileProvider>,
    { wrapper: IntlTestProvider },
  );
  return { ...rig, ...view, onResult };
}

async function ensure(rig?: Rig) {
  const drawn = draw(rig);
  await userEvent.click(screen.getByRole("button", { name: "実行" }));
  await settle();
  return drawn;
}

async function typeAndSubmit(name: string) {
  const user = userEvent.setup();
  if (name !== "") await user.type(input(), name);
  await user.click(submit());
  await settle();
}

describe("useNaming", () => {
  it("描いただけでは、名前を読まず、ダイアログを出さない", async () => {
    // Given

    // When
    const drawn = draw();
    await settle();

    // Then
    expect(drawn.select).not.toHaveBeenCalled();
    expect(queryDialog()).toBeNull();
  });

  it("サーバー側の描画では、ダイアログを描かない", () => {
    // Given
    const rig = createProfileRig(null);

    // When
    const html = renderToString(
      <IntlTestProvider>
        <ProfileProvider profile={rig.profile}>
          <Probe onResult={() => {}} />
        </ProfileProvider>
      </IntlTestProvider>,
    );

    // Then
    expect(html).toBe('<button type="button">実行</button>');
  });

  describe("名前がある", () => {
    it("端末の写しに名前があれば、読まずにokにし、ダイアログを出さない", async () => {
      // Given
      const rig = createProfileRig("鈴木", "佐藤");
      rig.select.mockReturnValue(new Promise<never>(() => {}));

      // When
      const drawn = await ensure(rig);

      // Then
      expect(drawn.onResult).toHaveBeenCalledExactlyOnceWith({ status: "ok" });
      expect(drawn.select).not.toHaveBeenCalled();
      expect(queryDialog()).toBeNull();
    });

    it.each([
      ["未設定", null],
      ["無い", undefined],
    ])(
      "端末の写しが%sでも、サーバーに名前があれば、okにし、ダイアログを出さず、名前を書かない",
      async (_name, cached) => {
        // Given
        const rig = createProfileRig("佐藤", cached);

        // When
        const drawn = await ensure(rig);

        // Then
        expect(drawn.onResult).toHaveBeenCalledExactlyOnceWith({
          status: "ok",
        });
        expect(queryDialog()).toBeNull();
        expect(drawn.update).not.toHaveBeenCalled();
      },
    );
  });

  describe("名前を読めない", () => {
    it.each([
      ["未設定", null, "offline"],
      ["無い", undefined, "error"],
    ] as const)(
      "端末の写しが%sで読み込みがoffline・errorなら、その結果にし、ダイアログを出さない",
      async (_name, cached, status) => {
        // Given
        const rig = createProfileRig("佐藤", cached);
        if (status === "offline") {
          rig.select.mockImplementation(rig.offlineReply as never);
        } else {
          rig.select.mockResolvedValue(PROFILE_FAILED as never);
        }

        // When
        const drawn = await ensure(rig);

        // Then
        expect(drawn.onResult).toHaveBeenCalledExactlyOnceWith({ status });
        expect(queryDialog()).toBeNull();
      },
    );
  });

  describe("名前を決める", () => {
    it("どこにも名前が無ければ、渡した理由とボタンの文言、空の欄のダイアログを出し、結果を決めない", async () => {
      // Given

      // When
      const drawn = await ensure();

      // Then
      expect(
        screen.getByRole("dialog", { name: t("setupTitle") }),
      ).toHaveTextContent("理由");
      expect(input()).toHaveValue("");
      expect(submit()).toBeEnabled();
      expect(drawn.onResult).not.toHaveBeenCalled();
    });

    it.each([
      ["空", ""],
      ["空白だけ", "   "],
    ])("%sの名前は保存せず、入力を求める", async (_name, value) => {
      // Given
      const drawn = await ensure();

      // When
      await typeAndSubmit(value);

      // Then
      expect(drawn.update).not.toHaveBeenCalled();
      expect(input()).toHaveAccessibleDescription(t("required"));
      expect(drawn.onResult).not.toHaveBeenCalled();
    });

    it("保存に成功すると、閉じてokにする", async () => {
      // Given
      const drawn = await ensure();

      // When
      await typeAndSubmit("鈴木");

      // Then
      expect(drawn.update).toHaveBeenCalledTimes(1);
      expect(drawn.update.mock.calls[0]?.[0].values).toEqual({ name: "鈴木" });
      expect(queryDialog()).toBeNull();
      expect(drawn.onResult).toHaveBeenCalledExactlyOnceWith({ status: "ok" });
    });

    it.each([
      ["error", "failed"],
      ["offline", "offline"],
    ] as const)(
      "保存が%sなら、理由を示して入力とダイアログを残し、もう一度押して成功するとokにする",
      async (status, message) => {
        // Given
        const drawn = await ensure();
        drawn.update.mockImplementationOnce(
          status === "offline"
            ? (drawn.offlineReply as never)
            : ((async () => PROFILE_FAILED) as never),
        );
        await typeAndSubmit("鈴木");
        expect(screen.getByRole("alert")).toHaveTextContent(t(message));
        expect(input()).toHaveValue("鈴木");
        expect(drawn.onResult).not.toHaveBeenCalled();
        drawn.connectivity.goOnline();

        // When
        await userEvent.click(submit());
        await settle();

        // Then
        expect(drawn.onResult).toHaveBeenCalledExactlyOnceWith({
          status: "ok",
        });
        expect(queryDialog()).toBeNull();
      },
    );

    it.each([
      ["Esc", () => userEvent.keyboard("{Escape}")],
      ["背景", () => userEvent.click(backdrop())],
    ])("%sで閉じると、cancelledにし、保存しない", async (_name, close) => {
      // Given
      const drawn = await ensure();

      // When
      await close();
      await settle();

      // Then
      expect(drawn.onResult).toHaveBeenCalledExactlyOnceWith({
        status: "cancelled",
      });
      expect(drawn.update).not.toHaveBeenCalled();
      expect(queryDialog()).toBeNull();
    });

    it("保存中のEscでは閉じず、結果を決めない", async () => {
      // Given
      const drawn = await ensure();
      drawn.update.mockReturnValue(new Promise<never>(() => {}));
      await typeAndSubmit("鈴木");

      // When
      await userEvent.keyboard("{Escape}");

      // Then
      expect(queryDialog()).not.toBeNull();
      expect(drawn.onResult).not.toHaveBeenCalled();
    });
  });

  describe("画面を離れる", () => {
    it("入力中に外すと、cancelledにする", async () => {
      // Given
      const drawn = await ensure();

      // When
      drawn.unmount();
      await settle();

      // Then
      expect(drawn.onResult).toHaveBeenCalledExactlyOnceWith({
        status: "cancelled",
      });
    });

    it("保存中に外して、後から保存が成功しても、cancelledのままである", async () => {
      // Given
      const drawn = await ensure();
      const reply = Promise.withResolvers<never>();
      drawn.update.mockReturnValue(reply.promise);
      await typeAndSubmit("鈴木");

      // When
      drawn.unmount();
      await act(async () =>
        reply.resolve({ data: null, error: null, status: 200 } as never),
      );

      // Then
      expect(drawn.update).toHaveBeenCalledTimes(1);
      expect(drawn.onResult).toHaveBeenCalledExactlyOnceWith({
        status: "cancelled",
      });
    });

    it.each([
      ["名前があればok", "佐藤", "ok"],
      ["名前が無ければcancelled", null, "cancelled"],
    ])("読み込み中に外すと、%sにする", async (_name, name, status) => {
      // Given
      const rig = createProfileRig(null);
      const reply = Promise.withResolvers<never>();
      rig.select.mockReturnValue(reply.promise);
      const drawn = await ensure(rig);

      // When
      drawn.unmount();
      await act(async () =>
        reply.resolve({ data: { name }, error: null, status: 200 } as never),
      );

      // Then
      expect(drawn.onResult).toHaveBeenCalledExactlyOnceWith({ status });
    });
  });
});
