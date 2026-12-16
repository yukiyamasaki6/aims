import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { usePageRestore } from "./use-page-restore";

function firePageShow(persisted: boolean) {
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted }));
}

describe("usePageRestore", () => {
  it("bfcacheからの復元(persistedが真)のときだけ呼ぶ", () => {
    // Given
    const onRestore = vi.fn();
    renderHook(() => usePageRestore(onRestore));

    // When
    firePageShow(false);
    const callsAfterNormalShow = onRestore.mock.calls.length;
    firePageShow(true);

    // Then
    expect(callsAfterNormalShow).toBe(0);
    expect(onRestore).toHaveBeenCalledTimes(1);
  });
});
