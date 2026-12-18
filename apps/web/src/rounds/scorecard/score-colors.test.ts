import { describe, expect, it } from "vitest";
import type { ScoringTargetFace } from "../rules";
import { contrastText, formatAverage, ringColorFor } from "./score-colors";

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
    // Given
    const bright = ["#FFFFFF", "#FFE600"];

    // When
    const colors = bright.map(contrastText);

    // Then
    expect(colors).toEqual(["#231F20", "#231F20"]);
  });

  it("輝度が低い色には、白の文字色を返す", () => {
    // Given
    const dark = ["#000000", "#00508C"];

    // When
    const colors = dark.map(contrastText);

    // Then
    expect(colors).toEqual(["#FFFFFF", "#FFFFFF"]);
  });
});

describe("ringColorFor", () => {
  it("的のキー構成にある点数は、そのキーのリング色を返す", () => {
    // Given
    const scores = ["8", "2"];

    // When
    const colors = scores.map((score) => ringColorFor(redWhiteFace, score));

    // Then
    expect(colors).toEqual(["#F65058", "#FFFFFF"]);
  });

  it("Mと的に無い点数は、キー構成の末尾(M)の色を返す", () => {
    // Given
    const scores = ["M", "5"];

    // When
    const colors = scores.map((score) => ringColorFor(redWhiteFace, score));

    // Then
    expect(colors).toEqual(["#4CD964", "#4CD964"]);
  });

  it("的が未定義のときも、例外にならず色を返す", () => {
    // Given

    // When
    const color = ringColorFor(undefined, "M");

    // Then
    expect(color).toBe("#4CD964");
  });
});

// 平均は合計÷入力済みの本数で求まるため、入力も同じ割り算で作る。
describe("formatAverage", () => {
  it("10未満の平均は、小数点以下2桁で示す(1未満と0を含む)", () => {
    // Given
    const averages = [9 / 1, 28 / 3, 2 / 3, 0 / 3];

    // When
    const shown = averages.map(formatAverage);

    // Then
    expect(shown).toEqual(["9.00", "9.33", "0.67", "0.00"]);
  });

  it("小数第3位がちょうど5の平均は、切り上げる", () => {
    // Given
    // 3÷40=0.075と399÷40=9.975は、2進では5より僅かに小さい値になる。
    const averages = [3 / 40, 399 / 40, 1997 / 200];

    // When
    const shown = averages.map(formatAverage);

    // Then
    expect(shown).toEqual(["0.08", "9.98", "9.99"]);
  });

  it("10の平均と、四捨五入して10になる平均は「10.0」と示し、10に届かない平均は小数点以下2桁のままにする", () => {
    // Given
    const averages = [10 / 1, 1999 / 200, 2159 / 216, 1998 / 200];

    // When
    const shown = averages.map(formatAverage);

    // Then
    expect(shown).toEqual(["10.0", "10.0", "10.0", "9.99"]);
  });

  it("平均が無い(射った本数が0)ときは「-」にする", () => {
    // Given

    // When
    const shown = formatAverage(null);

    // Then
    expect(shown).toBe("-");
  });
});
