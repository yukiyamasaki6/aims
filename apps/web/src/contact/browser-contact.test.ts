import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrowserContact } from "./index";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("createBrowserContact", () => {
  describe("版の読み出し", () => {
    it("NEXT_PUBLIC_APP_VERSIONがabc1234のとき、abc1234を返す", () => {
      // Given
      vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "abc1234");
      const contact = createBrowserContact(() => null);

      // When
      const version = contact.readAppVersion();

      // Then
      expect(version).toBe("abc1234");
    });

    it.each([
      ["未設定", undefined],
      ["空文字", ""],
    ])("NEXT_PUBLIC_APP_VERSIONが%sのとき、nullを返す", (_name, value) => {
      // Given
      if (value === undefined) vi.stubEnv("NEXT_PUBLIC_APP_VERSION", undefined);
      else vi.stubEnv("NEXT_PUBLIC_APP_VERSION", value);
      const contact = createBrowserContact(() => null);

      // When
      const version = contact.readAppVersion();

      // Then
      expect(version).toBeNull();
    });
  });

  describe("userAgentの読み出し", () => {
    it("navigator.userAgentがUA-xのとき、UA-xを返す", () => {
      // Given
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue("UA-x");
      const contact = createBrowserContact(() => null);

      // When
      const userAgent = contact.readUserAgent();

      // Then
      expect(userAgent).toBe("UA-x");
    });
  });
});
