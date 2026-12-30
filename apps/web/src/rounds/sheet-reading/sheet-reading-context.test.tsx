import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SheetReadingProvider } from "./sheet-reading-context";
import { createFakeSheetReading } from "./sheet-reading-test-helpers";

afterEach(() => {
  Reflect.deleteProperty(navigator, "connection");
});

describe("SheetReadingProvider", () => {
  it("アプリを開いたときに、部品の取得を求める", () => {
    // Given
    const reading = createFakeSheetReading();

    // When
    render(
      <SheetReadingProvider reading={reading}>
        <div />
      </SheetReadingProvider>,
    );

    // Then
    expect(reading.requestPreparation).toHaveBeenCalledOnce();
  });

  it("通信量の節約が設定された端末では、開始の画面を開くまで取得を求めない", () => {
    // Given
    const reading = createFakeSheetReading();
    vi.stubGlobal("navigator", {
      ...navigator,
      connection: { saveData: true },
    });

    // When
    render(
      <SheetReadingProvider reading={reading}>
        <div />
      </SheetReadingProvider>,
    );

    // Then
    expect(reading.requestPreparation).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
