import { describe, expect, it, vi } from "vitest";
import { BLANK_CLASS } from "./read-arrows";
import { createSheetReading } from "./sheet-reading";

const photo = new Blob(["photo"]);
const gray = { data: new Uint8Array(4), width: 2, height: 2 };

function setup(options: { version?: string | null; classes?: number[] } = {}) {
  const classes = options.classes ?? new Array<number>(144).fill(BLANK_CLASS);
  const recognize = vi.fn(async () => classes);
  const decodePhoto = vi.fn(async () => gray);
  const reading = createSheetReading({
    storage: {
      local: () => ({ read: () => null, write: vi.fn(), remove: vi.fn() }),
    },
    identity: { read: () => "user-1" },
    parts: {
      version: async () =>
        options.version === undefined ? "v1" : options.version,
      prepare: vi.fn(),
    },
    decodePhoto,
    recognize,
  });
  return { reading, recognize, decodePhoto };
}

describe("read", () => {
  it("部品が使えないときは、写真を読まず、準備中と答える", async () => {
    // Given
    const { reading, decodePhoto } = setup({ version: null });

    // When
    const result = await reading.read(photo);

    // Then
    expect(result).toEqual({ kind: "preparing" });
    expect(decodePhoto).not.toHaveBeenCalled();
  });

  it("写真を濃淡にして、使える版の部品で認識し、読んだ距離と版を返す", async () => {
    // Given
    const classes = new Array<number>(144).fill(BLANK_CLASS);
    classes[0] = 0;
    const { reading, recognize } = setup({ classes });

    // When
    const result = await reading.read(photo);

    // Then
    expect(recognize).toHaveBeenCalledWith(gray, "v1");
    expect(result).toMatchObject({
      kind: "read",
      version: "v1",
      distances: [{ arrows: [{ scoreStr: "X" }] }],
    });
  });

  it("矢が1本も読めなければ、読めなかったと答える", async () => {
    // Given
    const { reading } = setup();

    // When
    const result = await reading.read(photo);

    // Then
    expect(result).toEqual({ kind: "nothing" });
  });
});
