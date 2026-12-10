import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Reference } from "./reference";
import { ReferenceProvider, useReference } from "./reference-context";

describe("ReferenceProvider", () => {
  it("提供した写しの持ち主を、子孫のuseReferenceが返す", () => {
    // Given
    const reference = { savePreset: vi.fn() } as unknown as Reference;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <ReferenceProvider reference={reference}>{children}</ReferenceProvider>
    );

    // When
    const { result } = renderHook(() => useReference(), { wrapper });

    // Then
    expect(result.current).toBe(reference);
  });

  it("提供が無いとき、useReferenceは投げる", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const call = () => renderHook(() => useReference());

    // Then
    expect(call).toThrow("ReferenceProvider がありません。");
  });
});
