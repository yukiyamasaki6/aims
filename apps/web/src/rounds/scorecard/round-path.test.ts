import { describe, expect, it } from "vitest";
import { ROUND_FRAME_PATH } from "@/routes";
import { roundIdOfPath } from "./round-path";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("roundIdOfPath", () => {
  it("詳細の経路のUUIDを、大文字を含めて読む", () => {
    expect(roundIdOfPath(`/rounds/${ID}`)).toBe(ID);
    expect(roundIdOfPath(`/rounds/${ID.toUpperCase()}`)).toBe(ID.toUpperCase());
  });

  it.each([
    ["枠のプレースホルダー", ROUND_FRAME_PATH],
    ["UUIDでないID", "/rounds/abc"],
    ["UUIDの後ろに文字が続く", `/rounds/${ID}x`],
    ["下の階層", `/rounds/${ID}/edit`],
  ])("%sはnull", (_label, path) => {
    expect(roundIdOfPath(path)).toBeNull();
  });
});
