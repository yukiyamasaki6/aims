import { beforeEach, describe, expect, it } from "vitest";
import { createStorage } from "@/storage";
import { createSheetOrigins } from "./sheet-origins";

beforeEach(() => {
  localStorage.clear();
});

describe("createSheetOrigins", () => {
  it("記録したラウンドの出所(読んだ部品の版)を読める", () => {
    // Given
    const origins = createSheetOrigins({
      storage: createStorage(),
      identity: { read: () => "user-1" },
    });

    // When
    origins.record("round-1", "v1");

    // Then
    expect(origins.versionOf("round-1")).toBe("v1");
    expect(origins.versionOf("round-2")).toBeNull();
  });

  it("利用者ごとに分かれ、別の利用者の出所は読めない", () => {
    // Given
    const storage = createStorage();
    createSheetOrigins({ storage, identity: { read: () => "user-1" } }).record(
      "round-1",
      "v1",
    );

    // When
    const other = createSheetOrigins({
      storage,
      identity: { read: () => "user-2" },
    });

    // Then
    expect(other.versionOf("round-1")).toBeNull();
  });

  it("利用者が決まっていないときは、何も残さない", () => {
    // Given
    const origins = createSheetOrigins({
      storage: createStorage(),
      identity: { read: () => null },
    });

    // When
    origins.record("round-1", "v1");

    // Then
    expect(localStorage.length).toBe(0);
  });
});
