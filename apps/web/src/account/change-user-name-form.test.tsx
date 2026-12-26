import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ProfileProvider } from "@/profile";
import {
  createProfileRig,
  PROFILE_FAILED,
} from "@/profile/profile-test-helpers";
import { AccountProvider } from "./account-context";
import { AccountSettings } from "./account-settings";
import { createAccountHarness } from "./account-test-helpers";

const authText = translatorFor("auth");
const profileText = translatorFor("profile");
const sharedText = translatorFor("shared");

const settle = () => act(async () => {});
const pending = () => new Promise<never>(() => {});
const okResponse = (data: unknown = null) => ({
  data,
  error: null,
  status: 200,
});

// 設定パネルのユーザー名の変更の画面を描く。名前は、端末の写しと、サーバーの応答から読む。
function show(rig = createProfileRig("佐藤", "佐藤")) {
  const h = createAccountHarness();
  const onBack = vi.fn();
  const rendered = render(
    <AccountProvider account={h.account}>
      <ProfileProvider profile={rig.profile}>
        <AccountSettings
          view="user-name"
          onMove={vi.fn()}
          onBack={onBack}
          takeGoogleReturn={() => null}
        />
      </ProfileProvider>
    </AccountProvider>,
    { wrapper: IntlTestProvider },
  );
  return { ...rendered, rig, onBack };
}

const input = () =>
  screen.getByRole("textbox", { name: profileText("userName") });
const save = () => screen.getByRole("button", { name: sharedText("nameSave") });
const retry = () =>
  screen.getByRole("button", { name: sharedText("fetchRetry") });
const headerBack = () =>
  within(screen.getByRole("banner")).getByRole("button", {
    name: authText("back"),
  });

async function changeTo(name: string) {
  const user = userEvent.setup();
  await user.clear(input());
  await user.type(input(), name);
}

describe("ユーザー名の変更の画面", () => {
  describe("表示", () => {
    it("見出しと戻る操作、決めた名前の入力欄、保存の操作を出し、ダイアログは出さない", async () => {
      // Given
      // When
      show();
      await settle();

      // Then
      expect(
        screen.getByRole("heading", { name: profileText("userName") }),
      ).toBeVisible();
      expect(headerBack()).toBeVisible();
      expect(input()).toHaveValue("佐藤");
      expect(save()).toBeEnabled();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("名前が未設定なら、入力欄は空で、「未設定」を薄い文字で示す", async () => {
      // Given
      // When
      show(createProfileRig(null, null));
      await settle();

      // Then
      expect(input()).toHaveValue("");
      expect(input()).toHaveAttribute(
        "placeholder",
        profileText("userNamePlaceholder"),
      );
    });

    it("端末に名前の写しがあれば、サーバーの応答を待たずに入力欄へ入れる", () => {
      // Given
      const rig = createProfileRig("佐藤", "佐藤");
      rig.select.mockReturnValue(pending());

      // When
      show(rig);

      // Then
      expect(input()).toHaveValue("佐藤");
    });

    it("端末に写しが無く読み込みの応答を待つ間は、見出しと戻る操作は出すが入力欄と保存の操作は出さず、応答が届くと読み込んだ名前の入力欄を出す", async () => {
      // Given
      const rig = createProfileRig("佐藤");
      const reply = Promise.withResolvers<ReturnType<typeof okResponse>>();
      rig.select.mockReturnValueOnce(reply.promise);
      show(rig);
      expect(
        screen.getByRole("heading", { name: profileText("userName") }),
      ).toBeVisible();
      expect(headerBack()).toBeVisible();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(
        screen.queryByRole("button", { name: sharedText("nameSave") }),
      ).toBeNull();

      // When
      reply.resolve(okResponse({ name: "佐藤" }));
      await settle();

      // Then
      expect(input()).toHaveValue("佐藤");
      expect(save()).toBeEnabled();
    });

    it("端末に写しが無く通信できずに読めなかった後、通信が戻ると、再試行を押さずに読み直して入力欄を出す", async () => {
      // Given
      const rig = createProfileRig("佐藤");
      rig.select.mockImplementationOnce(rig.offlineReply as never);
      show(rig);
      await settle();
      expect(screen.getByText(sharedText("offline"))).toBeInTheDocument();

      // When
      await act(async () => rig.connectivity.goOnline());
      await settle();

      // Then
      expect(input()).toHaveValue("佐藤");
    });

    it("端末に写しが無く読み込みに失敗したら、入力欄の代わりに失敗と再試行を出し、再試行で読めたら入力欄を出す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = createProfileRig("佐藤");
      rig.select.mockResolvedValueOnce(PROFILE_FAILED);
      show(rig);
      await settle();
      expect(screen.getByRole("alert")).toHaveTextContent(
        sharedText("fetchFailed"),
      );
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(headerBack()).toBeVisible();

      // When
      await user.click(retry());
      await settle();

      // Then
      expect(input()).toHaveValue("佐藤");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("入力の途中に、裏の読み込みが別の名前を返しても、入力は変えない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = createProfileRig("鈴木", "佐藤");
      const reply = Promise.withResolvers<ReturnType<typeof okResponse>>();
      rig.select.mockReturnValueOnce(reply.promise);
      show(rig);
      await user.type(input(), "A");

      // When
      reply.resolve(okResponse({ name: "鈴木" }));
      await settle();

      // Then
      expect(input()).toHaveValue("佐藤A");
    });
  });

  describe("保存", () => {
    it("名前を変えて保存すると、新しい名前で1回更新し、分類へ戻る操作を1回呼ぶ", async () => {
      // Given
      const { rig, onBack } = show();
      await settle();
      await changeTo("鈴木");

      // When
      await userEvent.click(save());
      await settle();

      // Then
      expect(rig.update).toHaveBeenCalledTimes(1);
      expect(rig.update.mock.calls[0]?.[0].values).toEqual({ name: "鈴木" });
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    it("更新が失敗したら、「変更に失敗しました。」を示し、入力した名前を残し、戻らない", async () => {
      // Given
      const { rig, onBack } = show();
      await settle();
      rig.update.mockResolvedValueOnce(PROFILE_FAILED);
      await changeTo("鈴木");

      // When
      await userEvent.click(save());
      await settle();

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(
        profileText("failed"),
      );
      expect(input()).toHaveValue("鈴木");
      expect(onBack).not.toHaveBeenCalled();
    });

    it("空の名前を保存すると、更新を送らず、「ユーザー名を入力してください。」を示し、戻らない", async () => {
      // Given
      const { rig, onBack } = show();
      await settle();
      await userEvent.clear(input());

      // When
      await userEvent.click(save());
      await settle();

      // Then
      expect(rig.update).not.toHaveBeenCalled();
      expect(input()).toHaveAccessibleDescription(profileText("required"));
      expect(onBack).not.toHaveBeenCalled();
    });

    it("保存の応答を待つ間に画面が外れ、その後に成功の応答が届いても、分類へ戻る操作を呼ばない", async () => {
      // Given
      const reply = Promise.withResolvers<void>();
      const { rig, onBack, unmount } = show();
      await settle();
      rig.update.mockImplementationOnce(async () => {
        await reply.promise;
        return okResponse();
      });
      await changeTo("鈴木");
      await userEvent.click(save());
      unmount();

      // When
      reply.resolve();
      await settle();

      // Then
      expect(rig.update).toHaveBeenCalledTimes(1);
      expect(onBack).not.toHaveBeenCalled();
    });
  });

  describe("戻る", () => {
    it("ヘッダーの戻る操作を押すと、分類へ戻る操作を1回呼ぶ", async () => {
      // Given
      const { onBack } = show();
      await settle();

      // When
      await userEvent.click(headerBack());

      // Then
      expect(onBack).toHaveBeenCalledTimes(1);
    });
  });
});
