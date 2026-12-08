import { render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  type AccountProcedures,
  AccountProceduresProvider,
  useAccountProcedures,
} from "./account-procedures-context";

// 中身は渡すだけで呼ばないため、空の値で足りる。
const procedures = {} as AccountProcedures;

describe("AccountProceduresProvider", () => {
  it("提供した手続きを、子孫のuseAccountProceduresが返す", () => {
    // Given
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AccountProceduresProvider procedures={procedures}>
        {children}
      </AccountProceduresProvider>
    );

    // When
    const { result } = renderHook(() => useAccountProcedures(), { wrapper });

    // Then
    expect(result.current).toBe(procedures);
  });

  it("子要素を描画する", () => {
    // Given
    // When
    const { getByText } = render(
      <AccountProceduresProvider procedures={procedures}>
        <p>子要素</p>
      </AccountProceduresProvider>,
    );

    // Then
    expect(getByText("子要素")).toBeInTheDocument();
  });

  it("提供が無いとき、useAccountProceduresは投げる", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const render = () => renderHook(() => useAccountProcedures());

    // Then
    expect(render).toThrow();
  });
});
