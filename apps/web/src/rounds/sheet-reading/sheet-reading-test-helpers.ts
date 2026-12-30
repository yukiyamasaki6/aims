// 写真の読み取りの偽物。部品は準備中のまま、読み取りは何も読めない。
import { vi } from "vitest";
import type { SheetReading } from "./sheet-reading";

export function createFakeSheetReading(): SheetReading {
  return {
    origins: { record: vi.fn(), versionOf: () => null },
    version: async () => null,
    requestPreparation: vi.fn(),
    read: async () => ({ kind: "preparing" }),
  };
}
