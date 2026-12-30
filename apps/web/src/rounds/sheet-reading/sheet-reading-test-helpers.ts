// 写真の読み取りの偽物。WebGPUは使えず、部品は準備中のまま、読み取りは何も読めない。
import { vi } from "vitest";
import type { SheetReading } from "./sheet-reading";

export function createFakeSheetReading(): SheetReading {
  return {
    origins: { record: vi.fn(), versionOf: () => null },
    support: async () => "none",
    version: async () => null,
    requestPreparation: vi.fn(async () => {}),
    warmUp: vi.fn(async () => {}),
    release: vi.fn(),
    read: async () => ({ kind: "unsupported" }),
  };
}
