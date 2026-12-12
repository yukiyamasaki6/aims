import { afterEach, describe, expect, it, vi } from "vitest";
import { roundInvitePath, teamInvitePath } from "@/routes";
import { createBrowserInvitation } from "./browser-invitation";

// ブラウザの機能を差し替える。後で、差し替える前の状態に戻す。
const replaced: string[] = [];
function provide(name: "share" | "clipboard", value: unknown) {
  Object.defineProperty(navigator, name, { configurable: true, value });
  replaced.push(name);
}

afterEach(() => {
  for (const name of replaced.splice(0)) {
    Reflect.deleteProperty(navigator, name);
  }
});

const URL_OF_INVITE = "https://aims.test/rounds/join?invite=0123456789AB";

describe("createBrowserInvitation", () => {
  describe("urlOf", () => {
    it.each([
      [roundInvitePath, "/rounds/join?invite=0123456789AB"],
      [teamInvitePath, "/teams/join?invite=0123456789AB"],
    ])("今のサイトの絶対URLにする(%#)", (pathOf, path) => {
      // Given
      const invitation = createBrowserInvitation();

      // When
      const url = invitation.urlOf(pathOf("0123456789AB"));

      // Then
      expect(url).toBe(`${window.location.origin}${path}`);
    });
  });

  describe("canShare", () => {
    it.each([
      ["ある", vi.fn(), true],
      ["ない", undefined, false],
    ])("端末の共有の機能が%sなら、その有無を返す", (_name, share, expected) => {
      // Given
      provide("share", share);

      // When
      const result = createBrowserInvitation().canShare();

      // Then
      expect(result).toBe(expected);
    });
  });

  describe("share", () => {
    const Content = { text: "招待の共有文", url: URL_OF_INVITE };

    it("共有文とURLを、端末の共有の機能に別々に渡す", async () => {
      // Given
      const share = vi.fn(async () => {});
      provide("share", share);

      // When
      await createBrowserInvitation().share(Content);

      // Then
      expect(share).toHaveBeenCalledExactlyOnceWith(Content);
    });

    it.each([
      ["利用者の取消", "AbortError"],
      ["ほかの失敗", "NotAllowedError"],
    ])("%sは、例外を投げない", async (_name, error) => {
      // Given
      provide("share", async () => {
        throw new DOMException("share", error);
      });

      // When
      const result = createBrowserInvitation().share(Content);

      // Then
      await expect(result).resolves.toBeUndefined();
    });
  });

  describe("copy", () => {
    it("渡した文字列をクリップボードへ書き、真を返す", async () => {
      // Given
      const writeText = vi.fn(async () => {});
      provide("clipboard", { writeText });

      // When
      const result = await createBrowserInvitation().copy("0123-4567-89AB");

      // Then
      expect(result).toBe(true);
      expect(writeText).toHaveBeenCalledExactlyOnceWith("0123-4567-89AB");
    });

    it("書き込みが拒否されたら、偽を返す", async () => {
      // Given
      provide("clipboard", {
        writeText: async () => {
          throw new DOMException("denied", "NotAllowedError");
        },
      });

      // When
      const result = await createBrowserInvitation().copy("0123-4567-89AB");

      // Then
      expect(result).toBe(false);
    });
  });
});
