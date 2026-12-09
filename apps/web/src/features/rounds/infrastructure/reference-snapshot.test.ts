import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBrowserIdentityStore } from "@/features/auth/infrastructure/browser-identity-store";
import {
  createReferenceSnapshots,
  eraseReferenceSnapshots,
} from "./reference-snapshot";

const IDENTITY_KEY = "aims:local-user-id";

const identityReader = createBrowserIdentityStore();
const snapshots = createReferenceSnapshots(identityReader);

beforeEach(() => {
  localStorage.setItem(IDENTITY_KEY, "user-1");
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

// 端末の識別によらず、ユーザーのキーに保存された値を読む。
function storedData(userId: string): unknown {
  const raw = localStorage.getItem(`aims:reference:presets:${userId}`);
  return raw === null ? null : (JSON.parse(raw) as { data: unknown }).data;
}

describe("reference-snapshot", () => {
  it("保存したユーザーの識別で読める", () => {
    // Given
    snapshots.save("presets", "user-1", { a: 1 });

    // When
    const loaded = snapshots.load("presets");

    // Then
    expect(loaded).toEqual({ a: 1 });
  });

  it("種類が違うものは読めない", () => {
    // Given
    snapshots.save("presets", "user-1", { a: 1 });

    // When
    const loaded = snapshots.load("target-faces");

    // Then
    expect(loaded).toBeNull();
  });

  it("別のユーザーの識別では、前のユーザーの保存済みを読めない", () => {
    // Given
    snapshots.save("presets", "user-1", { a: 1 });
    localStorage.setItem(IDENTITY_KEY, "user-2");

    // When
    const loaded = snapshots.load("presets");

    // Then
    expect(loaded).toBeNull();
  });

  it("同じ読み手で、識別が変わる前後に続けて読むと、そのときの識別の保存済みを読む", () => {
    // Given
    snapshots.save("presets", "user-a", { owner: "a" });
    snapshots.save("presets", "user-b", { owner: "b" });
    localStorage.setItem(IDENTITY_KEY, "user-a");

    // When
    const beforeChange = snapshots.load("presets");
    localStorage.setItem(IDENTITY_KEY, "user-b");
    const afterChange = snapshots.load("presets");

    // Then
    expect(beforeChange).toEqual({ owner: "a" });
    expect(afterChange).toEqual({ owner: "b" });
  });

  it("識別が無いときは読めない", () => {
    // Given
    snapshots.save("presets", "user-1", { a: 1 });
    localStorage.removeItem(IDENTITY_KEY);

    // When
    const loaded = snapshots.load("presets");

    // Then
    expect(loaded).toBeNull();
  });

  it("shapeが現在のselect文字列と違うものは、無いものとして扱う", () => {
    // Given
    localStorage.setItem(
      "aims:reference:presets:user-1",
      JSON.stringify({ shape: "id, old", data: { a: 1 } }),
    );

    // When
    const loaded = snapshots.load("presets");

    // Then
    expect(loaded).toBeNull();
  });

  it("取得する項目の並びが違う的の保存がある状態で、取得を保存すると読める", () => {
    // Given
    localStorage.setItem(
      "aims:reference:target-faces:user-1",
      JSON.stringify({
        shape:
          "id, name, size, format, bow_type, target_face_spots(center_x, center_y, target_face_rings(radius, color, line_color, z_index, score_str, score_int))",
        data: [{ id: "face-1", name: "項目の並びが違う的" }],
      }),
    );

    // When
    snapshots.save("target-faces", "user-1", [
      { id: "face-1", placement: "single" },
    ]);

    // Then
    expect(snapshots.load("target-faces")).toEqual([
      { id: "face-1", placement: "single" },
    ]);
  });

  it("保存済みがあっても、保存は常に上書きする", () => {
    // Given
    snapshots.save("presets", "user-1", { v: "first" });

    // When
    snapshots.save("presets", "user-1", { v: "second" });

    // Then
    expect(snapshots.load("presets")).toEqual({ v: "second" });
  });
});

describe("eraseReferenceSnapshots", () => {
  it("指定した利用者の全ての種類の参照データを消し、他の利用者の参照データは消さない", () => {
    // Given
    snapshots.save("presets", "user-1", { a: 1 });
    snapshots.save("target-faces", "user-1", [{ id: "face-1" }]);
    snapshots.save("presets", "user-2", { b: 2 });
    snapshots.save("target-faces", "user-2", [{ id: "face-2" }]);

    // When
    eraseReferenceSnapshots("user-1");

    // Then
    expect(localStorage.getItem("aims:reference:presets:user-1")).toBeNull();
    expect(
      localStorage.getItem("aims:reference:target-faces:user-1"),
    ).toBeNull();
    expect(storedData("user-2")).toEqual({ b: 2 });
    expect(
      localStorage.getItem("aims:reference:target-faces:user-2"),
    ).not.toBeNull();
  });

  it("消す参照データが無くても、投げない", () => {
    // Given
    // When
    const erase = () => eraseReferenceSnapshots("user-1");

    // Then
    expect(erase).not.toThrow();
  });
});
