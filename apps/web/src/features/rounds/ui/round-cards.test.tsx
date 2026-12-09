import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { DistanceSubtotal } from "../domain/round-list";
import { cardStages } from "./card-layout";
import { DistanceCards, RoundCards, RoundCardsSkeleton } from "./round-cards";
import { distanceListItem, roundListItem } from "./round-stores-test-helpers";

const roundsText = translatorFor("rounds");

afterEach(() => {
  vi.restoreAllMocks();
});

function renderWith(children: ReactNode) {
  render(children, { wrapper: IntlTestProvider });
  return screen.getByRole("listitem");
}

function renderRound(
  overrides: Parameters<typeof roundListItem>[0] = {},
  withOwners = false,
) {
  return renderWith(
    <RoundCards
      rounds={[roundListItem(overrides)]}
      origin="history"
      withOwners={withOwners}
      onDelete={vi.fn()}
      onLeave={vi.fn()}
    />,
  );
}

function renderDistance(
  overrides: Parameters<typeof distanceListItem>[0] = {},
  withOwners = false,
) {
  return renderWith(
    <DistanceCards
      distances={[distanceListItem(overrides)]}
      withOwners={withOwners}
    />,
  );
}

type StripStages = (typeof cardStages)["round" | "roundWithOwners"];
const CELL_COUNTS = [2, 3, 4] as const;

// jsdomはスタイルシートを読まないため、各セルの段階のクラスから、セル数cの段階で出るセルの文字を求める。
// `only`のクラスはそのセル数だけ、`from`のクラスはそのセル数以上で出す。
function cellsAt(card: HTMLElement, stages: StripStages, cells: number) {
  const strip = card.querySelector(
    `[class="${`shrink-0 self-stretch ${stages.strip}`}"]`,
  );
  if (!strip) throw new Error("strip not found");
  return Array.from(strip.querySelectorAll("span"))
    .filter((element) => {
      const name = element.className;
      const only = CELL_COUNTS.find((c) => name.includes(stages.only[c]));
      if (only !== undefined) return only === cells;
      const from = CELL_COUNTS.find((c) => name.includes(stages.from[c]));
      return from !== undefined && from <= cells;
    })
    .map((element) => element.textContent);
}

const metersOf = (card: HTMLElement) => card.textContent?.match(/\d+m/g) ?? [];
const metersOfText = (text: string | null) => text?.match(/\d+m/)?.[0];
const marked = (distance: number, total: number): DistanceSubtotal => ({
  distance,
  isMarked: true,
  total,
});
const meters = (distance: number) =>
  roundsText("historyDistanceMarked", { distance: String(distance) });
const many = (count: number) =>
  Array.from({ length: count }, (_, i) => marked(100 - i * 10, (i + 1) * 11));

describe("RoundCards", () => {
  it("距離が列の数以下なら全て出し、列の数を超えるときだけ「+N」を出す(境界の両側)", () => {
    // Given
    // When
    const card = renderRound({ distances: many(4) });

    // Then
    expect(cellsAt(card, cardStages.round, 4).map(metersOfText)).toEqual([
      "100m",
      "90m",
      "80m",
      "70m",
    ]);
    expect(cellsAt(card, cardStages.round, 4).join("")).not.toContain("+");
  });

  it.each([
    [4, 5, ["100m", "90m", "80m"], 2],
    [4, 6, ["100m", "90m", "80m"], 3],
    [3, 5, ["100m", "90m"], 3],
    [2, 5, ["100m"], 4],
  ])(
    "セル数%sの段階で距離が%s個なら、(セル数-1)個の距離と、残りを示す「+N」を出す",
    (cells, count, shown, rest) => {
      // Given
      // When
      const card = renderRound({ distances: many(count) });

      // Then
      const texts = cellsAt(card, cardStages.round, cells);
      expect(texts.slice(0, -1).map(metersOfText)).toEqual(shown);
      expect(texts.at(-1)).toBe(
        roundsText("historyDistancesRest", { count: String(rest) }),
      );
    },
  );

  it("所有者の名前の列を出すカードは、列を含む段階で距離一覧と所有者の列を出し、出さないカードは列の分だけ狭い段階で出す", () => {
    // Given
    const distances = many(2);

    // When
    const withOwners = renderRound({ distances, ownerNames: ["佐藤"] }, true);
    const owners =
      within(withOwners).getByText("佐藤").parentElement?.parentElement
        ?.className;
    const withOwnersStrip = withOwners.querySelector(
      `[class*="${cardStages.roundWithOwners.strip}"]`,
    );
    cleanup();
    const plain = renderRound({ distances });
    const plainStrip = plain.querySelector(
      `[class*="${cardStages.round.strip}"]`,
    );

    // Then
    expect(owners).toContain(cardStages.owners);
    expect(withOwnersStrip).not.toBeNull();
    expect(plainStrip).not.toBeNull();
  });

  it("距離のないラウンドは、距離一覧を置かない", () => {
    // Given
    // When
    const card = renderRound({ distances: [], total: 0 });

    // Then
    expect(
      card.querySelector(`[class*="${cardStages.round.strip}"]`),
    ).toBeNull();
  });

  it("フィールドの行はMarked/Unmarkedを距離に添え、距離のない無印は距離を表示しない", () => {
    // Given
    const distances: DistanceSubtotal[] = [
      { distance: 70, isMarked: true, total: 1 },
      { distance: 50, isMarked: false, total: 2 },
      { distance: null, isMarked: false, total: 3 },
    ];

    // When
    const card = renderRound({ format: "field", distances, total: 6 });

    // Then
    expect(card).toHaveTextContent(roundsText("distanceMarked"));
    expect(card).toHaveTextContent(roundsText("distanceUnmarked"));
    expect(metersOf(card)).toEqual(["70m", "50m"]);
  });

  it.each(["outdoor", "indoor"])(
    "フィールド以外(%s)の行はMarked/Unmarkedを表示せず、距離と小計を表示する",
    (format) => {
      // Given
      const distances: DistanceSubtotal[] = [
        { distance: 70, isMarked: true, total: 11 },
        { distance: 50, isMarked: false, total: 22 },
      ];

      // When
      const card = renderRound({ format, distances, total: 33 });

      // Then
      expect(card).not.toHaveTextContent(/marked/i);
      expect(card).toHaveTextContent(`${meters(70)}11${meters(50)}22`);
    },
  );

  it.each([
    ["outdoor", "recurve"],
    ["indoor", "barebow"],
    ["field", "compound"],
  ])("種別(%s)と弓種(%s)を設定の表示名で表示する", (format, bowType) => {
    // Given
    const overrides = { format, bowType };

    // When
    const card = renderRound(overrides);

    // Then
    expect(card).toHaveTextContent(
      roundsText(`formatOption.${format as "outdoor"}`),
    );
    expect(card).toHaveTextContent(
      roundsText(`bowTypeOption.${bowType as "recurve"}`),
    );
  });

  it("自分が所有者のラウンドの行だけがメニューを持つ", () => {
    // Given
    const rounds = [
      roundListItem({ id: "owned", name: "自分の記録", owned: true }),
      roundListItem({ id: "teammate", name: "仲間の記録", owned: false }),
    ];

    // When
    render(
      <RoundCards
        rounds={rounds}
        origin="history"
        onDelete={vi.fn()}
        onLeave={vi.fn()}
      />,
      {
        wrapper: IntlTestProvider,
      },
    );

    // Then
    const [owned, teammate] = screen.getAllByRole("listitem");
    expect(within(owned).getByTestId("round-menu-trigger")).toBeInTheDocument();
    expect(within(teammate).queryByTestId("round-menu-trigger")).toBeNull();
  });
});

describe("RoundCards のメニュー", () => {
  async function openMenu(
    overrides: Parameters<typeof roundListItem>[0],
    onLeave = vi.fn(),
  ) {
    const user = userEvent.setup();
    const round = roundListItem(overrides);
    render(
      <RoundCards
        rounds={[round]}
        origin="home"
        onDelete={vi.fn()}
        onLeave={onLeave}
      />,
      { wrapper: IntlTestProvider },
    );
    await user.click(screen.getByTestId("round-menu-trigger"));
    return { user, round };
  }

  it("削除できるラウンドのメニューは、削除の項目だけを出す", async () => {
    // Given
    const overrides = { owned: true, deletable: true };

    // When
    await openMenu(overrides);

    // Then
    expect(await screen.findByTestId("round-delete")).toBeInTheDocument();
    expect(screen.queryByTestId("round-leave")).toBeNull();
  });

  it("ほかに所有者がいる自分のラウンドは、「ラウンドから抜ける」を押すと、そのラウンドを渡す", async () => {
    // Given
    const onLeave = vi.fn();
    const { user, round } = await openMenu(
      { owned: true, deletable: false },
      onLeave,
    );

    // When
    await user.click(await screen.findByTestId("round-leave"));

    // Then
    expect(onLeave).toHaveBeenCalledExactlyOnceWith(round);
    expect(screen.queryByTestId("round-delete")).toBeNull();
  });
});

describe("所有者の名前", () => {
  type Unit = "round" | "distance";

  // 指定した単位と所有者の名前の列の有無の一覧を、1件で描画する。
  function renderUnit(unit: Unit, withOwners: boolean, ownerNames: string[]) {
    render(
      unit === "round" ? (
        <RoundCards
          rounds={[roundListItem({ name: "午前練習", ownerNames })]}
          origin="history"
          withOwners={withOwners}
          onDelete={vi.fn()}
          onLeave={vi.fn()}
        />
      ) : (
        <DistanceCards
          distances={[distanceListItem({ name: "午前練習", ownerNames })]}
          withOwners={withOwners}
        />
      ),
      { wrapper: IntlTestProvider },
    );
    return screen.getByRole("listitem");
  }

  // 所有者の名前の列(名前を縦に並べる要素)の各行の文字。列は、先頭の名前の親の要素。
  const ownerLines = (card: HTMLElement, first: string) =>
    Array.from(
      within(card).getByText(first).parentElement?.children ?? [],
      (element) => element.textContent,
    );

  describe.each(["round", "distance"] as const)("%s単位", (unit) => {
    it.each([
      [["佐藤"], ["佐藤"]],
      [
        ["佐藤", "鈴木"],
        ["佐藤", "鈴木"],
      ],
      [
        ["佐藤", "鈴木", "高橋"],
        ["佐藤", "鈴木", "高橋"],
      ],
      [
        ["佐藤", "鈴木", "高橋", "田中"],
        ["佐藤", "鈴木", "+2"],
      ],
      [
        ["佐藤", "鈴木", "高橋", "田中", "伊藤"],
        ["佐藤", "鈴木", "+3"],
      ],
    ])(
      "所有者の名前の列は、所有者の名前%jを縦に並べ、4人以上は2人の名前と「+N」にする",
      (ownerNames, lines) => {
        // Given

        // When
        const card = renderUnit(unit, true, ownerNames);

        // Then
        expect(ownerLines(card, "佐藤")).toEqual(lines);
      },
    );

    it("所有者の名前の列は、所有者の名前がなければ名前を表示しない", () => {
      // Given

      // When
      const card = renderUnit(unit, true, []);

      // Then
      expect(card).toHaveTextContent("午前練習");
      expect(card).not.toHaveTextContent("佐藤");
    });

    it("所有者の名前の列を出さない一覧は、所有者の名前を持つ項目でも表示しない", () => {
      // Given

      // When
      const card = renderUnit(unit, false, ["佐藤"]);

      // Then
      expect(card).toHaveTextContent("午前練習");
      expect(card).not.toHaveTextContent("佐藤");
    });
  });
});

describe("DistanceCards", () => {
  it("日付・ラウンド名・種別・弓種・距離・小計を表示し、「小計」の文言と距離のn/Nを付けない", () => {
    // Given
    const overrides = {
      name: "午前練習",
      roundDate: "2026-09-15",
      format: "indoor",
      bowType: "barebow",
      distance: 30,
      total: 321,
    };

    // When
    const card = renderDistance(overrides);

    // Then
    expect(card).toHaveTextContent("2026/09/15");
    expect(card).toHaveTextContent("午前練習");
    expect(card).toHaveTextContent(roundsText("formatOption.indoor"));
    expect(card).toHaveTextContent(roundsText("bowTypeOption.barebow"));
    expect(card).toHaveTextContent(meters(30));
    expect(card.textContent).toMatch(/321$/);
    expect(card).not.toHaveTextContent("小計");
    expect(card.textContent?.replace("2026/09/15", "")).not.toMatch(/\d+\/\d+/);
  });

  it("フィールドの行はMarked/Unmarkedを距離に添え、フィールド以外は表示しない", () => {
    // Given
    const field = { format: "field", isMarked: false, distance: 50 };
    const outdoor = { format: "outdoor", isMarked: false, distance: 50 };

    // When
    const fieldCard = renderDistance(field);
    const fieldText = fieldCard.textContent;
    cleanup();
    const outdoorCard = renderDistance(outdoor);

    // Then
    expect(fieldText).toContain(roundsText("distanceUnmarked"));
    expect(outdoorCard).not.toHaveTextContent(/marked/i);
    expect(outdoorCard).toHaveTextContent(meters(50));
  });

  it.each([
    [false, cardStages.distance],
    [true, cardStages.distanceWithOwners],
  ])(
    "距離の列は、所有者の名前の列の有無(%s)に応じた段階のクラスで出す",
    (withOwners, stage) => {
      // Given
      // When
      const card = renderDistance({ distance: 30 }, withOwners);

      // Then
      expect(
        within(card).getByText(meters(30)).closest(`[class*="${stage}"]`),
      ).not.toBeNull();
    },
  );

  it("メニューを持たない", () => {
    // Given
    const overrides = {};

    // When
    renderDistance(overrides);

    // Then
    expect(screen.queryByTestId("round-menu-trigger")).toBeNull();
  });
});

describe("RoundCardsSkeleton", () => {
  it("ラウンドの取得中のスケルトンは3行である", () => {
    // Given
    // 描画だけを確かめ、棒の形や大きさは期待値にしない。

    // When
    render(<RoundCardsSkeleton />, { wrapper: IntlTestProvider });

    // Then
    expect(screen.getAllByTestId("round-skeleton-row")).toHaveLength(3);
  });
});
