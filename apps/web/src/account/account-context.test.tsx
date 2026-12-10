import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { AccountProvider, useAccount } from "./account-context";
import { createAccountHarness } from "./account-test-helpers";

describe("アカウントの文脈", () => {
  it("提供した手続きを、子孫のuseAccountが返す", () => {
    // Given
    const { account } = createAccountHarness();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AccountProvider account={account}>{children}</AccountProvider>
    );

    // When
    const { result } = renderHook(() => useAccount(), { wrapper });

    // Then
    expect(result.current).toBe(account);
  });

  it("提供が無いとき、useAccountは投げる", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const render = () => renderHook(() => useAccount());

    // Then
    expect(render).toThrow();
  });
});
