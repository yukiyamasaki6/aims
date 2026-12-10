import { describe, expect, it } from "vitest";
import type { ScoringTargetFace } from "../rules";
import {
  contrastText,
  formatAverage,
  paleTone,
  ringColorFor,
} from "./score-colors";

// 赤白の的(8点が赤、2点が白)。
const redWhiteFace: ScoringTargetFace = {
  id: "red-white",
  target_face_spots: [
    {
      target_face_rings: [
        { score_str: "8", score_int: 8, z_index: 2, color: "#F65058" },
        { score_str: "2", score_int: 2, z_index: 1, color: "#FFFFFF" },
      ],
    },
  ],
};

describe("contrastText", () => {
  it("輝度が高い色には、黒系の文字色を返す", () => {
    expect(contrastText("#FFFFFF")).toBe("#231F20");
    expect(contrastText("#FFE600")).toBe("#231F20");
  });

  it("輝度が低い色には、白の文字色を返す", () => {
    expect(contrastText("#000000")).toBe("#FFFFFF");
    expect(contrastText("#00508C")).toBe("#FFFFFF");
  });

  it("輝度のしきい値の前後で、文字色が切り替わる", () => {
    // 輝度0.6の前後: #999999は0.6(しきい値ちょうど)、#9A9A9Aは0.604。
    expect(contrastText("#999999")).toBe("#FFFFFF");
    expect(contrastText("#9A9A9A")).toBe("#231F20");
  });
});

describe("paleTone", () => {
  it("色相と彩度を保って明度を上げた背景色と、固定の黒系の文字色を返す", () => {
    expect(paleTone("#F65058")).toEqual({ bg: "#FDCED1", fg: "#231F20" });
    expect(paleTone("#FFFFFF")).toEqual({ bg: "#E6E6E6", fg: "#231F20" });
  });

  it("無彩色でも例外にならず、灰色の背景色を返す", () => {
    expect(paleTone("#808080")).toEqual({ bg: "#E6E6E6", fg: "#231F20" });
  });

  it.each([
    ["黄", "#FFE600"],
    ["緑", "#4CD964"],
    ["青", "#00508C"],
    ["紫", "#8000FF"],
    ["赤紫", "#FF0080"],
  ])("%sの色相でも、明度0.9の薄い色を返す", (_name, hex) => {
    const { bg } = paleTone(hex);
    expect(bg).toMatch(/^#[0-9A-F]{6}$/);
    expect(bg).not.toBe("#E6E6E6");
  });
});

describe("ringColorFor", () => {
  it("的のキー構成にある点数は、そのキーのリング色を返す", () => {
    expect(ringColorFor(redWhiteFace, "8")).toBe("#F65058");
    expect(ringColorFor(redWhiteFace, "2")).toBe("#FFFFFF");
  });

  it("Mと的に無い点数は、キー構成の末尾(M)の色を返す", () => {
    expect(ringColorFor(redWhiteFace, "M")).toBe("#4CD964");
    expect(ringColorFor(redWhiteFace, "5")).toBe("#4CD964");
  });

  it("的が未定義のときも、例外にならず色を返す", () => {
    expect(ringColorFor(undefined, "M")).toBe("#4CD964");
  });
});

// 平均は合計÷入力済みの本数で求まるため、入力も同じ割り算で作る。
describe("L-03 formatAverage", () => {
  it("10未満の平均は、小数点以下2桁で示す(1未満と0を含む)", () => {
    expect([9 / 1, 28 / 3, 2 / 3, 0 / 3].map(formatAverage)).toEqual([
      "9.00",
      "9.33",
      "0.67",
      "0.00",
    ]);
  });

  it("小数第3位がちょうど5の平均は、切り上げる", () => {
    // 3÷40=0.075と399÷40=9.975は、2進では5より僅かに小さい値になる。
    expect([3 / 40, 399 / 40, 1997 / 200].map(formatAverage)).toEqual([
      "0.08",
      "9.98",
      "9.99",
    ]);
  });

  it("10の平均と、四捨五入して10になる平均は「10.0」と示し、10に届かない平均は小数点以下2桁のままにする", () => {
    expect(
      [10 / 1, 1999 / 200, 2159 / 216, 1998 / 200].map(formatAverage),
    ).toEqual(["10.0", "10.0", "10.0", "9.99"]);
  });

  it("平均が無いときは空にする", () => {
    expect(formatAverage(null)).toBe("");
  });
});
