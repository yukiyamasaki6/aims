import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { roundPath } from "@/routes";
import type { DistanceSubtotal } from "./card-items";
import { distanceListItem, roundListItem } from "./card-items-test-helpers";
import { cardStages } from "./card-layout";
import {
  DistanceCards,
  RoundCards,
  RoundCardsSkeleton,
  RowNotice,
} from "./round-cards";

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

  it("フィールド以外の行はMarked/Unmarkedを表示せず、距離と小計を表示する", () => {
    // Given
    const distances: DistanceSubtotal[] = [
      { distance: 70, isMarked: true, total: 11 },
      { distance: 50, isMarked: false, total: 22 },
    ];

    // When
    const card = renderRound({ format: "outdoor", distances, total: 33 });

    // Then
    expect(card).not.toHaveTextContent(/marked/i);
    expect(card).toHaveTextContent(`${meters(70)}11${meters(50)}22`);
  });

  it("種別と弓種を設定の表示名で表示する", () => {
    // Given
    const overrides = { format: "indoor", bowType: "barebow" };

    // When
    const card = renderRound(overrides);

    // Then
    expect(card).toHaveTextContent(roundsText("formatOption.indoor"));
    expect(card).toHaveTextContent(roundsText("bowTypeOption.barebow"));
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
  // 所有者の名前の列の有無と所有者の名前を指定して、ラウンド1件を描画する。
  function renderOwners(withOwners: boolean, ownerNames: string[]) {
    return renderRound({ name: "午前練習", ownerNames }, withOwners);
  }

  // 所有者の名前の列(名前を縦に並べる要素)の各行の文字。列は、先頭の名前の親の要素。
  const ownerLines = (card: HTMLElement, first: string) =>
    Array.from(
      within(card).getByText(first).parentElement?.children ?? [],
      (element) => element.textContent,
    );

  it.each([
    [
      ["佐藤", "鈴木", "高橋"],
      ["佐藤", "鈴木", "高橋"],
    ],
    [
      ["佐藤", "鈴木", "高橋", "田中"],
      ["佐藤", "鈴木", "+2"],
    ],
  ])(
    "所有者の名前の列は、所有者の名前%jを縦に並べ、4人以上は2人の名前と「+N」にする",
    (ownerNames, lines) => {
      // Given

      // When
      const card = renderOwners(true, ownerNames);

      // Then
      expect(ownerLines(card, "佐藤")).toEqual(lines);
    },
  );

  it("所有者の名前の列は、所有者の名前がなければ名前を表示しない", () => {
    // Given

    // When
    const card = renderOwners(true, []);

    // Then
    expect(card).toHaveTextContent("午前練習");
    expect(card).not.toHaveTextContent("佐藤");
  });

  it("所有者の名前の列を出さない一覧は、所有者の名前を持つ項目でも表示しない", () => {
    // Given

    // When
    const card = renderOwners(false, ["佐藤"]);

    // Then
    expect(card).toHaveTextContent("午前練習");
    expect(card).not.toHaveTextContent("佐藤");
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
});

describe("カードの行き先", () => {
  it.each([
    ["history", roundPath("round-1", "history")],
    ["home", roundPath("round-1")],
  ] as const)(
    "ラウンドのカードは、遷移元%sを載せた詳細の経路へのリンクで、日付をスラッシュでつなぐ",
    (origin, href) => {
      // Given
      // When
      render(
        <RoundCards
          rounds={[roundListItem({ roundDate: "2026-01-05" })]}
          origin={origin}
          onDelete={vi.fn()}
          onLeave={vi.fn()}
        />,
        { wrapper: IntlTestProvider },
      );

      // Then
      const link = screen.getByRole("link");
      expect(link).toHaveAttribute("href", href);
      expect(link).toHaveTextContent("2026/01/05");
    },
  );

  it("距離のカードは、属するラウンドの詳細へ、遷移元を履歴にして移るリンクである", () => {
    // Given
    // When
    render(
      <DistanceCards
        distances={[distanceListItem({ roundId: "round-9" })]}
        withOwners={false}
      />,
      { wrapper: IntlTestProvider },
    );

    // Then
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      roundPath("round-9", "history"),
    );
  });
});

describe("RoundCards のメニューの削除", () => {
  it("削除の項目を押すと、そのラウンドを渡す", async () => {
    // Given
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const round = roundListItem({ owned: true, deletable: true });
    render(
      <RoundCards
        rounds={[round]}
        origin="home"
        onDelete={onDelete}
        onLeave={vi.fn()}
      />,
      { wrapper: IntlTestProvider },
    );
    await user.click(screen.getByTestId("round-menu-trigger"));

    // When
    await user.click(await screen.findByTestId("round-delete"));

    // Then
    expect(onDelete).toHaveBeenCalledExactlyOnceWith(round);
  });
});

describe("RowNotice", () => {
  it("渡した文を表示する", () => {
    // Given
    // When
    render(<RowNotice>以上です</RowNotice>);

    // Then
    expect(screen.getByText("以上です")).toBeInTheDocument();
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
