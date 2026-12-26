import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "./account-context";
import { createAccountHarness } from "./account-test-helpers";
import { useGoogleReturn } from "./use-google-return";

// 読み込み時のURLを置き、フックを描く。戻りを外す書き直しと、開く操作の順を記録する。
function setup(url: string) {
  window.history.replaceState(null, "", url);
  const h = createAccountHarness();
  const calls: string[] = [];
  h.page.rewrite.mockImplementation((path) => {
    calls.push(`rewrite:${path}`);
  });
  const open = vi.fn(() => calls.push("open"));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AccountProvider account={h.account}>{children}</AccountProvider>
  );
  const { result } = renderHook(() => useGoogleReturn(open), { wrapper });
  return { take: result.current, calls };
}

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("useGoogleReturn", () => {
  it("印つきの戻りで読み込むと、戻りを外したURLに書き直してから設定パネルを開き、戻りは1回だけ取り出せる", () => {
    // Given
    // When
    const { take, calls } = setup(
      "/rounds/new?link-google=1&error=access_denied&error_description=cancelled",
    );

    // Then
    expect(calls).toEqual(["rewrite:/rounds/new", "open"]);
    expect(take()).toEqual({ kind: "cancelled" });
    expect(take()).toBeNull();
  });

  it.each([
    ["戻りが無い", "/rounds/new"],
    ["印の無いcodeの", "/rounds/new?code=auth-code"],
  ])(
    "%sURLで読み込むと、URLを変えず、開かず、取り出す戻りは無い",
    (_name, url) => {
      // Given
      // When
      const { take, calls } = setup(url);

      // Then
      expect(calls).toEqual([]);
      expect(take()).toBeNull();
    },
  );
});
