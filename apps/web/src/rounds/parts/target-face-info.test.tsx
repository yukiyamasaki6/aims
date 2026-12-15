import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { TargetFaceRing, TargetFaceSpotLayout } from "../rules";
import { TargetFaceIcon, TargetFaceInfo } from "./target-face-info";

const roundsText = translatorFor("rounds");

const yellowRing: TargetFaceRing = {
  radius: 8,
  color: "#FFE800",
  line_color: "#000000",
  z_index: 2,
  score_str: "9",
  score_int: 9,
};

const redRing: TargetFaceRing = {
  radius: 16,
  color: "#FF0000",
  line_color: "#000000",
  z_index: 1,
  score_str: "7",
  score_int: 7,
};

describe("TargetFaceInfo のスポットの図", () => {
  const twoSpotFace = {
    size: 40,
    target_face_spots: [
      { center_x: 0, center_y: 10, target_face_rings: [yellowRing, redRing] },
      { center_x: 10, center_y: -5, target_face_rings: [yellowRing, redRing] },
    ] satisfies TargetFaceSpotLayout[],
  };

  it("スポットごとにグループを描き、center_x/center_yの位置へ置く(center_yは上が正のため符号を反転する)", () => {
    // Given
    // When
    const { container } = render(<TargetFaceInfo face={twoSpotFace} />, {
      wrapper: IntlTestProvider,
    });

    // Then
    const groups = container.querySelectorAll("g");
    expect(groups).toHaveLength(2);
    expect(groups[0]).toHaveAttribute("transform", "translate(0 -10)");
    expect(groups[1]).toHaveAttribute("transform", "translate(10 5)");
    expect(groups[1].querySelectorAll("circle")).toHaveLength(2);
  });
});

describe("TargetFaceInfo", () => {
  const face = {
    size: 122,
    target_face_spots: [
      { center_x: 0, center_y: 0, target_face_rings: [yellowRing, redRing] },
    ],
  };

  it("的があれば、サイズと図を表示する", () => {
    const { container } = render(<TargetFaceInfo face={face} />, {
      wrapper: IntlTestProvider,
    });

    expect(container).toHaveTextContent("122cm");
    expect(container.querySelectorAll("svg").length).toBeGreaterThan(0);
  });

  it("中心と同じ色の得点帯しか無い的は、その得点帯の外周までを拡大図に切り出す", () => {
    // Given
    const plain = {
      size: 80,
      target_face_spots: [
        {
          center_x: 0,
          center_y: 0,
          target_face_rings: [yellowRing, { ...yellowRing, radius: 4 }],
        },
      ],
    };

    // When
    const { container } = render(<TargetFaceInfo face={plain} />, {
      wrapper: IntlTestProvider,
    });

    // Then
    const detail = [...container.querySelectorAll("svg")].at(-1);
    const [left, , width] = (detail?.getAttribute("viewBox") ?? "")
      .split(" ")
      .map(Number);
    expect(left + width).toBeGreaterThanOrEqual(8);
    expect(left + width).toBeLessThan(9);
  });

  it("中心の拡大図の得点の文字は、画面上10.5〜11.0pxになる", () => {
    // Given
    const ring = (
      radius: number,
      color: string,
      z: number,
    ): TargetFaceRing => ({
      ...yellowRing,
      radius,
      color,
      z_index: z,
    });
    const standardFace = {
      size: 122,
      target_face_spots: [
        {
          center_x: 0,
          center_y: 0,
          target_face_rings: [
            ring(3.05, "#FFE800", 4),
            ring(6.1, "#FFE800", 3),
            ring(12.2, "#FFE800", 2),
            ring(18.3, "#FF0000", 1),
          ],
        },
      ],
    };

    // When
    const { container } = render(<TargetFaceInfo face={standardFace} />, {
      wrapper: IntlTestProvider,
    });

    // Then
    // 得点の文字を持つ図は、中心の拡大図だけである。
    const score = container.querySelector("text") as Element;
    const detail = score.closest("svg") as SVGSVGElement;
    const viewBoxWidth = Number(detail.getAttribute("viewBox")?.split(" ")[2]);
    const fontPx =
      Number(score.getAttribute("font-size")) * (73 / viewBoxWidth);
    expect(fontPx).toBeGreaterThanOrEqual(10.5);
    expect(fontPx).toBeLessThanOrEqual(11);
    expect(fontPx).toBeGreaterThan(8.61);
  });

  it("中心と同じ色の得点帯は、間に別の色をはさんだ外側の同じ色を含めず、得点の文字を内側の帯の数だけ出す", () => {
    // Given
    const withRepeat = {
      size: 80,
      target_face_spots: [
        {
          center_x: 0,
          center_y: 0,
          target_face_rings: [
            { ...yellowRing, radius: 2, z_index: 3, score_str: "10" },
            { ...yellowRing, radius: 4, z_index: 2, score_str: "9" },
            { ...redRing, radius: 8, z_index: 1, score_str: "8" },
            { ...yellowRing, radius: 12, z_index: 0, score_str: "7" },
          ],
        },
      ],
    };

    // When
    const { container } = render(<TargetFaceInfo face={withRepeat} />, {
      wrapper: IntlTestProvider,
    });

    // Then
    expect(
      [...container.querySelectorAll("text")].map((t) => t.textContent),
    ).toEqual(["10", "9"]);
  });

  it("見つからないときは、「的データを取得できません」を表示する", () => {
    const { container } = render(<TargetFaceInfo face="missing" />, {
      wrapper: IntlTestProvider,
    });

    expect(container).toHaveTextContent(roundsText("targetFaceMissing"));
    expect(container.querySelector("svg")).toBeNull();
  });
});

describe("TargetFaceIcon", () => {
  it("全体像の図を指定の大きさで描く", () => {
    // Given
    const spots = [
      { center_x: 0, center_y: 0, target_face_rings: [yellowRing, redRing] },
    ];

    // When
    const { container } = render(<TargetFaceIcon spots={spots} size={48} />);

    // Then
    const figures = container.querySelectorAll("svg");
    expect(figures).toHaveLength(1);
    expect(figures[0]).toHaveAttribute("width", "48");
    expect(figures[0]).toHaveAttribute("height", "48");
    expect(figures[0].querySelectorAll("circle")).toHaveLength(2);
  });
});

describe("TargetFaceIcon の境界線", () => {
  it("境界線の色が無い得点帯は、境界線を描かない", () => {
    // Given
    const spots = [
      {
        center_x: 0,
        center_y: 0,
        target_face_rings: [{ ...yellowRing, line_color: null }, redRing],
      },
    ];

    // When
    const { container } = render(<TargetFaceIcon spots={spots} size={48} />);

    // Then
    const [inner, outer] = [...container.querySelectorAll("circle")].sort(
      (a, b) => Number(a.getAttribute("r")) - Number(b.getAttribute("r")),
    );
    expect(inner).toHaveAttribute("stroke", "none");
    expect(inner).toHaveAttribute("stroke-width", "0");
    expect(outer).toHaveAttribute("stroke", "#000000");
  });
});
