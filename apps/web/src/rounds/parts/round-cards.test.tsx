import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { AppLinkTestProvider } from "@/shell/app-link-test-helpers";
import type { DistanceSubtotal } from "./card-items";
import { distanceListItem, roundListItem } from "./card-items-test-helpers";
import { DistanceCards, RoundCards } from "./round-cards";

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <IntlTestProvider>
      <AppLinkTestProvider>{children}</AppLinkTestProvider>
    </IntlTestProvider>
  );
}

const roundsText = translatorFor("rounds");

afterEach(() => {
  vi.restoreAllMocks();
});

function renderWith(children: ReactNode) {
  render(children, { wrapper: Wrapper });
  return screen.getByRole("listitem");
}

function renderRound(
  overrides: Parameters<typeof roundListItem>[0] = {},
  withOwners = false,
) {
  return renderWith(
    <RoundCards
      rounds={[roundListItem(overrides)]}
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

// 文字が、挙げた順にカードの中に現れる。
function expectOrder(card: HTMLElement, texts: string[]) {
  const text = card.textContent ?? "";
  const positions = texts.map((value) => text.indexOf(value));
  expect(positions.every((position) => position >= 0)).toBe(true);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
}

const metersOf = (card: HTMLElement) => card.textContent?.match(/\d+m/g) ?? [];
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
  // jsdomは幅の段階(コンテナクエリ)を評価しないため、段ごとの「+N」は全て描かれる。段のクラスは解釈せず、描かれる「+N」の数え方だけを確かめる。
  it.each([
    [2, []],
    [3, ["+2"]],
    [4, ["+3", "+2"]],
    [5, ["+4", "+3", "+2"]],
  ])(
    "距離が%s個なら、列の数(セル数)を超える段ごとに、(セル数-1)個を除いた残りを示す「+N」を出す",
    (count, expected) => {
      // Given
      // When
      const card = renderRound({ distances: many(count) });

      // Then
      expect(
        within(card)
          .queryAllByText(/^\+\d+$/)
          .map((element) => element.textContent),
      ).toEqual(expected);
    },
  );

  it("距離のないラウンドは、距離一覧を置かない", () => {
    // Given
    // When
    const card = renderRound({ distances: [], total: 0 });

    // Then
    expect(metersOf(card)).toEqual([]);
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

  it.each([
    ["practice", "練習", "試合"],
    ["match", "試合", "練習"],
  ] as const)(
    "区分が%sのとき、練習でも試合でも、自分の区分の文字だけを表示する",
    (category, shown, hidden) => {
      // Given
      // When
      const card = renderRound({ name: "記録", category });

      // Then
      expect(card).toHaveTextContent(roundsText(`categoryOption.${category}`));
      expect(card.textContent).toContain(shown);
      expect(card.textContent).not.toContain(hidden);
    },
  );

  it("天気と風は設定があるときだけ表示名を表示し、未設定のときはどちらの文字も表示しない", () => {
    // Given
    const labels = [
      ...(["sunny", "cloudy", "light_rain", "rain", "snow"] as const).map(
        (value) => roundsText(`weatherOption.${value}`),
      ),
      ...(["calm", "weak", "medium", "strong"] as const).map((value) =>
        roundsText(`windOption.${value}`),
      ),
    ];

    // When
    const unset = renderRound({ weather: null, wind: null });
    const unsetText = unset.textContent ?? "";
    cleanup();
    const set = renderRound({ weather: "light_rain", wind: "weak" });

    // Then
    expect(labels.filter((label) => unsetText.includes(label))).toEqual([]);
    expect(set).toHaveTextContent(roundsText("weatherOption.light_rain"));
    expect(set).toHaveTextContent(roundsText("windOption.weak"));
  });

  it("天気だけ、風だけを設定したときは、設定した方だけを表示する", () => {
    // Given
    // When
    const weatherOnly = renderRound({ weather: "snow", wind: null });
    const weatherText = weatherOnly.textContent ?? "";
    cleanup();
    const windOnly = renderRound({ weather: null, wind: "strong" });

    // Then
    expect(weatherText).toContain(roundsText("weatherOption.snow"));
    expect(weatherText).not.toContain(roundsText("windOption.strong"));
    expect(windOnly).toHaveTextContent(roundsText("windOption.strong"));
    expect(windOnly).not.toHaveTextContent(roundsText("weatherOption.snow"));
  });

  it("区分は日付の隣に置き、タグは種別、弓種、天気、風の順に並ぶ", () => {
    // Given
    const overrides = {
      name: "記録",
      category: "match",
      format: "indoor",
      bowType: "barebow",
      weather: "light_rain",
      wind: "weak",
    } as const;

    // When
    const card = renderRound(overrides);

    // Then
    expectOrder(card, [
      "2026/09/15",
      roundsText("categoryOption.match"),
      "記録",
      roundsText("formatOption.indoor"),
      roundsText("bowTypeOption.barebow"),
      roundsText("weatherOption.light_rain"),
      roundsText("windOption.weak"),
    ]);
  });

  it("自分が所有者のラウンドの行だけがメニューを持つ", () => {
    // Given
    const rounds = [
      roundListItem({ id: "owned", name: "自分の記録", owned: true }),
      roundListItem({ id: "teammate", name: "仲間の記録", owned: false }),
    ];

    // When
    render(
      <RoundCards rounds={rounds} onDelete={vi.fn()} onLeave={vi.fn()} />,
      {
        wrapper: Wrapper,
      },
    );

    // Then
    const [owned, teammate] = screen.getAllByRole("listitem");
    expect(within(owned).getByTestId("round-menu-trigger")).toBeInTheDocument();
    expect(within(teammate).queryByTestId("round-menu-trigger")).toBeNull();
  });

  it("近射のカードは、距離ごとの一覧の場所に射数を単位付きで出し、合計点と開始のボタンの文言を出さない", () => {
    // Given
    // When
    const card = renderRound({
      mode: "blank_bale",
      arrowCount: 120,
      distances: [],
      total: 0,
    });

    // Then
    const arrowCount = roundsText("arrowCountUnit", { count: "120" });
    expect(card).toHaveTextContent(arrowCount);
    // 合計点の列は射数のセルの後ろに続くので、射数で終われば合計点が出ていない。
    expect(card.textContent?.endsWith(arrowCount)).toBe(true);
    expect(card).not.toHaveTextContent(roundsText("startBlankBale"));
  });
});

describe("DistanceCards の区分・天気・風", () => {
  it("距離単位のカードは、属するラウンドの区分を日付の隣に、種別、弓種、天気、風をタグの順に表示する", () => {
    // Given
    const overrides = {
      name: "記録",
      category: "match",
      weather: "light_rain",
      wind: "weak",
    } as const;

    // When
    const card = renderDistance(overrides);

    // Then
    expectOrder(card, [
      "2026/09/15",
      roundsText("categoryOption.match"),
      "記録",
      roundsText("formatOption.outdoor"),
      roundsText("bowTypeOption.recurve"),
      roundsText("weatherOption.light_rain"),
      roundsText("windOption.weak"),
    ]);
  });

  it("練習で天気と風が未設定の距離のカードは、区分に練習を表示し、天気と風の文字を表示しない", () => {
    // Given
    // When
    const card = renderDistance({
      name: "記録",
      category: "practice",
      weather: null,
      wind: null,
    });

    // Then
    expect(card).toHaveTextContent(roundsText("categoryOption.practice"));
    expect(card).not.toHaveTextContent(roundsText("categoryOption.match"));
    expect(card).not.toHaveTextContent(roundsText("weatherOption.sunny"));
    expect(card).not.toHaveTextContent(roundsText("windOption.weak"));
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
      <RoundCards rounds={[round]} onDelete={vi.fn()} onLeave={onLeave} />,
      { wrapper: Wrapper },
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
  it("距離のカードから開く詳細の遷移元は、点数一覧である", () => {
    // When
    const card = renderDistance({ roundId: "round-1" });

    // Then
    const href = within(card).getByRole("link").getAttribute("href") ?? "";
    const url = new URL(href, "http://localhost");
    expect(url.pathname).toBe("/rounds/round-1");
    expect(url.searchParams.get("from")).toBe("/rounds/history?return=1");
  });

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

describe("RoundCards のメニューの削除", () => {
  it("削除の項目を押すと、そのラウンドを渡す", async () => {
    // Given
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const round = roundListItem({ owned: true, deletable: true });
    render(
      <RoundCards rounds={[round]} onDelete={onDelete} onLeave={vi.fn()} />,
      { wrapper: Wrapper },
    );
    await user.click(screen.getByTestId("round-menu-trigger"));

    // When
    await user.click(await screen.findByTestId("round-delete"));

    // Then
    expect(onDelete).toHaveBeenCalledExactlyOnceWith(round);
  });
});
