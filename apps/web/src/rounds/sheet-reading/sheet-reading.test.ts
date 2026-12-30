import { describe, expect, it, vi } from "vitest";
import { createSheetReading, type GpuSupport } from "./sheet-reading";
import type { SheetRead } from "./sheet-round";

const photo = new Blob(["photo"]);
const gray = { data: new Uint8Array(4), width: 2, height: 2 };

function readWith(arrows: number[]): SheetRead {
  return {
    arrows,
    format: "outdoor",
    bow: "recurve",
    units: [{ index: 0, distance: 70, face: "Outdoor 122cm" }],
    date: null,
  };
}
const written = (() => {
  const a = new Array<number>(144).fill(12);
  a[0] = 0;
  return a;
})();

function setup(
  options: {
    support?: GpuSupport;
    version?: string | null;
    read?: SheetRead;
  } = {},
) {
  const recognize = vi.fn(async () => options.read ?? readWith(written));
  const decodePhoto = vi.fn(async () => gray);
  const warm = vi.fn(async () => {});
  const parts = {
    version: vi.fn(async () =>
      options.version === undefined ? "v1" : options.version,
    ),
    prepare: vi.fn(async () => {}),
  };
  const reading = createSheetReading({
    storage: {
      local: () => ({ read: () => null, write: vi.fn(), remove: vi.fn() }),
    },
    identity: { read: () => "user-1" },
    gpuSupport: async () => options.support ?? "fp32",
    parts,
    decodePhoto,
    recognize,
    warm,
    release: vi.fn(),
  });
  return { reading, recognize, decodePhoto, parts, warm };
}

describe("read", () => {
  it("WebGPUを使えない端末では、写真を読まず、使えないと答える", async () => {
    // Given
    const { reading, decodePhoto } = setup({ support: "none" });

    // When
    const result = await reading.read(photo);

    // Then
    expect(result).toEqual({ kind: "unsupported" });
    expect(decodePhoto).not.toHaveBeenCalled();
  });

  it("部品が使えないときは、写真を読まず、準備中と答える", async () => {
    // Given
    const { reading, decodePhoto } = setup({ version: null });

    // When
    const result = await reading.read(photo);

    // Then
    expect(result).toEqual({ kind: "preparing" });
    expect(decodePhoto).not.toHaveBeenCalled();
  });

  it("写真を濃淡にして、端末の精度の部品で認識し、読みの結果と版を返す", async () => {
    // Given
    const { reading, recognize, parts } = setup({ support: "fp16" });

    // When
    const result = await reading.read(photo);

    // Then
    expect(parts.version).toHaveBeenCalledWith("fp16");
    expect(recognize).toHaveBeenCalledWith(gray, "v1", "fp16");
    expect(result).toMatchObject({ kind: "read", version: "v1" });
  });

  it("矢が1本も読めなければ、読めなかったと答える", async () => {
    // Given
    const { reading } = setup({
      read: readWith(new Array<number>(144).fill(12)),
    });

    // When
    const result = await reading.read(photo);

    // Then
    expect(result).toEqual({ kind: "nothing" });
  });
});

describe("requestPreparation", () => {
  it("端末の精度の組を指して、部品の取得を求める", async () => {
    // Given
    const { reading, parts } = setup({ support: "fp32" });

    // When
    await reading.requestPreparation();

    // Then
    expect(parts.prepare).toHaveBeenCalledWith("fp32");
  });

  it("WebGPUを使えない端末では、部品を取得しない", async () => {
    // Given
    const { reading, parts } = setup({ support: "none" });

    // When
    await reading.requestPreparation();

    // Then
    expect(parts.prepare).not.toHaveBeenCalled();
  });
});

describe("warmUp", () => {
  it("使える部品の版で、認識の用意をする", async () => {
    // Given
    const { reading, warm } = setup({ support: "fp16" });

    // When
    await reading.warmUp();

    // Then
    expect(warm).toHaveBeenCalledWith("v1", "fp16");
  });

  it("準備中と、使えない端末では、何もしない", async () => {
    // Given
    const preparing = setup({ version: null });
    const none = setup({ support: "none" });

    // When
    await preparing.reading.warmUp();
    await none.reading.warmUp();

    // Then
    expect(preparing.warm).not.toHaveBeenCalled();
    expect(none.warm).not.toHaveBeenCalled();
  });
});
