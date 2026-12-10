import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { seedTargetFace } from "../rules/target-face-test-helpers";
import { DistanceInfo, PresetInfo } from "./preset-info";

const t = translatorFor("rounds");

function renderDistance(
  props: Partial<Parameters<typeof DistanceInfo>[0]> = {},
) {
  render(
    <DistanceInfo
      distance={70}
      isMarked={false}
      format="outdoor"
      face="missing"
      arrowsPerEnd={6}
      totalEnds={6}
      {...props}
    />,
    { wrapper: IntlTestProvider },
  );
}

describe("DistanceInfo", () => {
  it("距離があり、フィールド以外の種別ではMarked/Unmarkedを表示せず、エンドの構成を表示する", () => {
    // Given
    // When
    renderDistance({ distance: 70, format: "outdoor", arrowsPerEnd: 3 });

    // Then
    expect(screen.getByText("70m")).toBeInTheDocument();
    expect(
      screen.getByText(
        t("distanceEnds", { arrowsPerEnd: "3", totalEnds: "6" }),
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/marked/i)).not.toBeInTheDocument();
  });

  it("距離がなく、フィールド以外の種別では距離部分を表示しない", () => {
    // Given
    // When
    renderDistance({ distance: null, format: "outdoor" });

    // Then
    expect(screen.queryByText(/m$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/marked/i)).not.toBeInTheDocument();
  });

  it.each([
    [70, true, "Marked (70m)"],
    [null, false, "Unmarked"],
    [45, false, "Unmarked (45m)"],
  ] as const)(
    "フィールド種別で距離%s・Marked%sなら、「%s」と表示する",
    (distance, isMarked, text) => {
      // Given
      // When
      renderDistance({ distance, isMarked, format: "field" });

      // Then
      expect(screen.getByText(text)).toBeInTheDocument();
    },
  );

  it("的があれば、取得できない旨でなく、的の情報を表示する", () => {
    // Given
    const face = seedTargetFace("A1");

    // When
    renderDistance({ face });

    // Then
    expect(
      screen.getByText(t("targetFaceSize", { size: String(face.size) })),
    ).toBeInTheDocument();
    expect(screen.queryByText(t("targetFaceMissing"))).not.toBeInTheDocument();
  });
});

describe("PresetInfo", () => {
  it("種別と弓種を表示名で表示し、距離を渡した順に並べる", () => {
    // Given
    const distance = (key: string, meters: number) => ({
      key,
      distance: meters,
      isMarked: true,
      face: "missing" as const,
      arrowsPerEnd: 6,
      totalEnds: 6,
    });

    // When
    render(
      <PresetInfo
        format="indoor"
        bowType="barebow"
        distances={[distance("d-1", 70), distance("d-2", 50)]}
      />,
      { wrapper: IntlTestProvider },
    );

    // Then
    expect(
      screen.getByTestId("round-preset-format-bow-type"),
    ).toHaveTextContent(
      t("formatBowType", {
        format: t("formatOption.indoor"),
        bowType: t("bowTypeOption.barebow"),
      }),
    );
    expect(
      screen.getAllByText(/^\d+m$/).map((element) => element.textContent),
    ).toEqual(["70m", "50m"]);
  });
});
