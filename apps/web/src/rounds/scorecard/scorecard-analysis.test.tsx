// 詳細の記録と分析の切り替えと、得点分布の表示を、記録の持ち主の実物の上で確かめる。
import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  fetched,
  OTHER_USER,
  serverRound,
  USER,
} from "../ledger/round-records-test-helpers";
import type { DistanceChanges, ShotCell } from "../rules";
import {
  CREATED_ROUND_ID,
  createRound,
  renderScorecard,
  roundPathOf,
  SERVER_ROUND_ID,
} from "./scorecard-render-test-helpers";

type Records = Awaited<ReturnType<typeof renderScorecard>>["records"];
type ServerRound = ReturnType<typeof serverRound>;

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));

const t = translatorFor("rounds");

let viewport: FakeViewport;

beforeEach(() => {
  resetIndexedDb();
  viewport = installFakeViewport();
  Element.prototype.scrollBy = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  viewport.restore();
  window.history.replaceState(null, "", "/");
});

function distancesOf(records: Records) {
  const view = records.round(CREATED_ROUND_ID);
  return view.kind === "shown" ? view.state.distances : [];
}

// 距離(1始まり)のマス。
function cellOf(records: Records, distance: number, shot: number): ShotCell {
  return {
    distanceId: distancesOf(records)[distance - 1].id,
    endNumber: 1,
    shotNumber: shot,
  };
}

function write(
  records: Records,
  cell: ShotCell,
  score: string,
  shooterNumber = 1,
) {
  records.setShot(CREATED_ROUND_ID, cell, {
    scoreStr: score,
    scoreInt: score === "X" ? 10 : score === "M" ? 0 : Number(score),
    shooterNumber,
    x: null,
    y: null,
  });
}

// 距離ごとに、変える内容(無ければ最初の距離のコピー)と、1エンド目の点数を指定して、作成したラウンドを開く。
async function openWith(
  distances: { changes?: DistanceChanges; scores?: string[] }[],
) {
  return renderScorecard({
    prepare: (ledger) => {
      const roundId = createRound(ledger);
      distances.forEach(({ changes }, index) => {
        if (index > 0) ledger.records.addDistance(roundId);
        const { id } = distancesOf(ledger.records)[index];
        if (changes) ledger.records.changeDistance(roundId, id, changes);
      });
      distances.forEach(({ scores = [] }, index) => {
        scores.forEach((score, shot) => {
          write(
            ledger.records,
            cellOf(ledger.records, index + 1, shot + 1),
            score,
          );
        });
      });
    },
  });
}

async function openServer(round: ServerRound) {
  const view = await renderScorecard({ path: roundPathOf(round.id) });
  await view.ledger.fetch.single.requested();
  await act(async () => {
    view.ledger.fetch.single.respond(fetched(round));
  });
  await screen.findByTestId("shot-cell-1-1-1");
  return view;
}

type User = Awaited<ReturnType<typeof renderScorecard>>["user"];

async function choose(user: User, name: string) {
  await user.click(await screen.findByRole("radio", { name }));
}

const toAnalysis = (user: User) => choose(user, t("detailViewOption.analysis"));
const toRecord = (user: User) => choose(user, t("detailViewOption.record"));

const tabNames = () => screen.getAllByRole("tab").map((tab) => tab.textContent);

const distanceTab = (number: number, distance: string) =>
  t("analysisDistanceTab", { number: String(number), distance });

const arrows = (count: number) => `${t("analysisArrowCount")}${count}`;

const total = () => screen.getByTestId("analysis-total");

const row = (score: string) => screen.getByTestId(`analysis-row-${score}`);

// 点数の列の、棒の上の値。0本の列は値を持たない。
const barLabel = (score: string) =>
  row(score).textContent?.slice(0, -score.length);

const barHeight = (score: string) =>
  row(score).querySelector<HTMLElement>("[aria-hidden]")?.style.height;

function pointed() {
  return document
    .querySelector('[data-ring="cell"]')
    ?.getAttribute("data-testid");
}

function keypadIsOpen() {
  return screen.getByTestId("bottom-frame").style.minHeight !== "0px";
}

describe("記録と分析の切り替え", () => {
  it.each([
    ["入力中", "in_progress" as const],
    ["完了", "completed" as const],
  ])("%sのラウンドは「記録」で開く", async (_label, status) => {
    // Given

    // When
    await openServer(serverRound({ id: SERVER_ROUND_ID, status }));

    // Then
    expect(
      screen.getByRole("radio", { name: t("detailViewOption.record") }),
    ).toBeChecked();
    expect(screen.queryByTestId("analysis-distribution")).toBeNull();
  });

  it("分析の間は、点数を書く操作と完了にする操作を出さない", async () => {
    // Given
    const { user } = await openWith([{}]);

    // When
    await toAnalysis(user);

    // Then
    expect(screen.queryByTestId("score-button-9")).not.toBeVisible();
    expect(screen.getByTestId("complete-round-button")).not.toBeVisible();
  });

  it("分析を見て記録へ戻ると、指すマス・テンキー・戻せる内容・記録する射手がそのままである", async () => {
    // Given
    const { user } = await openWith([{}]);
    await user.click(
      screen.getByRole("combobox", { name: t("shooterSelectLabel") }),
    );
    await user.click(
      await screen.findByRole("option", {
        name: t("shooterLabel", { number: "2" }),
      }),
    );
    await user.click(screen.getByTestId("score-button-9"));
    await toAnalysis(user);

    // When
    await toRecord(user);

    // Then
    expect(pointed()).toBe("shot-cell-1-1-2");
    expect(keypadIsOpen()).toBe(true);
    expect(
      screen.getByRole("combobox", { name: t("shooterSelectLabel") }),
    ).toHaveTextContent(t("shooterLabel", { number: "2" }));
    expect(screen.getByTestId("score-button-undo")).toBeEnabled();
  });

  it("テンキーを閉じて分析を見ると、戻った後も閉じたままである", async () => {
    // Given
    const { user } = await openWith([{}]);
    await user.click(screen.getByTestId("keypad-toggle"));
    await toAnalysis(user);

    // When
    await toRecord(user);

    // Then
    expect(pointed()).toBeUndefined();
    expect(keypadIsOpen()).toBe(false);
  });

  it("距離の無いラウンドは分析で距離が無いことを示し、記録へ戻っても閉じた設定のダイアログは開かない", async () => {
    // Given
    const { user } = await renderScorecard({
      prepare: (ledger) =>
        ledger.records.create({ preset: null, roundDate: "2026-12-10" }),
    });
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await toAnalysis(user);
    expect(screen.getByText(t("analysisNoDistances"))).toBeInTheDocument();

    // When
    await toRecord(user);

    // Then
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("所有者でない人も分布を見られ、所有者の名前は出たままである", async () => {
    // Given
    const round = serverRound({
      id: SERVER_ROUND_ID,
      owners: [OTHER_USER],
      shots: [
        {
          end_number: 1,
          shot_number: 1,
          shooter_number: 1,
          score_str: "9",
          score_int: 9,
        },
      ],
    });
    round.owners[0].users = { name: "他の射手" };
    const { user } = await openServer(round);

    // When
    await toAnalysis(user);

    // Then
    expect(total()).toHaveTextContent(arrows(1));
    expect(screen.getByText("他の射手")).toBeVisible();
  });

  it("近射には切り替えが無い", async () => {
    // Given
    const round: ServerRound = {
      ...serverRound({ id: SERVER_ROUND_ID }),
      mode: "blank_bale",
      arrow_count: 0,
      distances: [],
    };
    const { ledger } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
    });
    await ledger.fetch.single.requested();

    // When
    await act(async () => {
      ledger.fetch.single.respond(fetched(round));
    });

    // Then
    expect(
      await screen.findByTestId("complete-round-button"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("ラウンドの内容を表示していない間と、見つからないときは、切り替えが無い", async () => {
    // Given
    const { ledger } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
    });
    await ledger.fetch.single.requested();
    expect(screen.queryByRole("radio")).toBeNull();

    // When
    await act(async () => {
      ledger.fetch.single.respond(fetched(null));
    });

    // Then
    expect(await screen.findByText(t("detailNotFound"))).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});

describe("得点分布", () => {
  it("距離ごとの先頭の距離を、点数の低い順の全ての列と、棒の上の本数と、最大の本数に合わせた棒の高さで表示する", async () => {
    // Given
    const { user } = await openWith([
      { scores: ["9", "9", "X"] },
      { changes: { distance: 50 }, scores: ["8"] },
    ]);

    // When
    await toAnalysis(user);

    // Then
    expect(
      screen.getByRole("radio", { name: t("analysisUnit.distance") }),
    ).toBeChecked();
    expect(
      screen.getByRole("radio", { name: t("analysisMeasure.count") }),
    ).toBeChecked();
    expect(tabNames()).toEqual([distanceTab(1, "70m"), distanceTab(2, "50m")]);
    expect(screen.getAllByTestId("analysis-distribution")).toHaveLength(1);
    expect(
      screen
        .getAllByTestId(/^analysis-row-/)
        .map((column) => column.dataset.testid?.replace("analysis-row-", "")),
    ).toEqual(["M", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "X"]);
    expect(barLabel("9")).toBe("2");
    expect(barLabel("X")).toBe("1");
    expect(barLabel("10")).toBe("");
    expect(barHeight("9")).toBe("100%");
    expect(barHeight("X")).toBe("50%");
    expect(total()).toHaveTextContent(arrows(3));
    expect(
      screen.getByRole("heading", { name: t("analysisChartHeading") }),
    ).toBeInTheDocument();
  });

  it("「割合」を選ぶと、棒の上の値が、四捨五入した割合の数字になる", async () => {
    // Given
    const { user } = await openWith([{ scores: ["9", "9", "X"] }]);
    await toAnalysis(user);

    // When
    await choose(user, t("analysisMeasure.percent"));

    // Then
    expect(barLabel("9")).toBe("67");
    expect(barLabel("X")).toBe("33");
  });

  // 122cmの的の列は、M・1〜10・Xの12列である。
  it.each([
    ["8と9", ["8", "9"], "8.50"],
    ["XとX(10点)", ["X", "X"], "10.0"],
    ["MとM(0点)", ["M", "M"], "0.00"],
  ])("%sの平均点を下に表示する", async (_label, scores, average) => {
    // Given
    const { user } = await openWith([{ scores }]);

    // When
    await toAnalysis(user);

    // Then
    expect(screen.getByTestId("analysis-average")).toHaveTextContent(
      `${t("scoreAverage")}${average}`,
    );
  });

  it("タブを押すと、その距離の分布に切り替わる", async () => {
    // Given
    const { user } = await openWith([
      { scores: ["9", "9"] },
      { scores: ["8"] },
    ]);
    await toAnalysis(user);

    // When
    await user.click(screen.getByRole("tab", { name: distanceTab(2, "70m") }));

    // Then
    expect(total()).toHaveTextContent(arrows(1));
    expect(barLabel("8")).toBe("1");
  });

  it("単位が条件のときは、同じ距離と的の距離の矢をまとめ、選んだ対象を単位ごとに覚える", async () => {
    // Given
    const { user } = await openWith([
      { scores: ["9"] },
      { changes: { distance: 50 }, scores: ["8", "8", "8"] },
      { changes: { distance: 70 }, scores: ["7"] },
    ]);
    await toAnalysis(user);
    await user.click(screen.getByRole("tab", { name: distanceTab(2, "50m") }));
    await choose(user, t("analysisUnit.combination"));
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(total()).toHaveTextContent(arrows(2));

    // When
    await choose(user, t("analysisUnit.distance"));

    // Then
    expect(
      screen.getByRole("tab", { name: distanceTab(2, "50m") }),
    ).toHaveAttribute("aria-selected", "true");
    expect(total()).toHaveTextContent(arrows(3));
  });

  it("記録で書いた点数は、分析に切り替えるとすぐ数える", async () => {
    // Given
    const { user } = await openWith([{ scores: ["9"] }]);
    await toAnalysis(user);
    await toRecord(user);
    await user.click(screen.getByTestId("score-button-8"));

    // When
    await toAnalysis(user);

    // Then
    expect(total()).toHaveTextContent(arrows(2));
    expect(barLabel("8")).toBe("1");
  });

  it("選んでいた距離が削除されると、先頭の距離に戻る", async () => {
    // Given
    const { user, records } = await openWith([
      { scores: ["9"] },
      { changes: { distance: 50 }, scores: ["8", "8"] },
    ]);
    await toAnalysis(user);
    await user.click(screen.getByRole("tab", { name: distanceTab(2, "50m") }));

    // When
    act(() => {
      records.removeDistance(CREATED_ROUND_ID, distancesOf(records)[1].id);
    });

    // Then
    expect(
      screen.getByRole("tab", { name: distanceTab(1, "70m") }),
    ).toHaveAttribute("aria-selected", "true");
    expect(total()).toHaveTextContent(arrows(1));
  });
});

describe("対象の要約", () => {
  const ends = t("distanceEnds", { arrowsPerEnd: "6", totalEnds: "6" });
  const size = t("targetFaceSize", { size: "122" });

  it.each([
    ["距離", "distance" as const, true],
    ["条件", "combination" as const, false],
  ])(
    "単位が%sのとき、距離と的を出し、射数とエンド数は単位が距離のときだけ出す",
    async (_label, unit, showsEnds) => {
      // Given
      const { user } = await openWith([{ scores: ["9"] }]);
      await toAnalysis(user);

      // When
      await choose(user, t(`analysisUnit.${unit}`));

      // Then
      const distribution = screen.getByTestId("analysis-distribution");
      expect(distribution).toHaveTextContent("70m");
      expect(distribution).toHaveTextContent(size);
      expect(within(distribution).queryByText(ends) !== null).toBe(showsEnds);
    },
  );
});

describe("距離(m)の無い距離の、条件のタブ", () => {
  // フィールドで、指定した距離(m)の並び(nullは距離(m)を決めないUnmarked)のラウンドを、単位を条件にして開く。
  async function openCombinations(meters: (number | null)[]) {
    const view = await renderScorecard({
      prepare: (ledger) => {
        const roundId = createRound(ledger);
        ledger.records.changeConfig(roundId, { format: "field" });
        meters.forEach((distance, index) => {
          if (index > 0) ledger.records.addDistance(roundId);
          const { id } = distancesOf(ledger.records)[index];
          ledger.records.changeDistance(roundId, id, {
            distance,
            isMarked: false,
          });
        });
      },
    });
    await toAnalysis(view.user);
    await choose(view.user, t("analysisUnit.combination"));
    return view;
  }

  const unmarked = t("distanceUnmarked");

  it("2つ以上あれば、距離の並び順の番号で区別する", async () => {
    // Given

    // When
    await openCombinations([null, 30, null]);

    // Then
    const [first, , third] = tabNames();
    expect(first?.startsWith(`${unmarked} (1)`)).toBe(true);
    expect(third?.startsWith(`${unmarked} (2)`)).toBe(true);
  });

  it("1つなら、番号を付けない", async () => {
    // Given

    // When
    await openCombinations([null, 30]);

    // Then
    expect(tabNames()[0]).not.toContain("(");
  });
});

describe("射順とエンドの絞り込み", () => {
  // 1距離目(70m、6射×6エンド)の2エンドに2本ずつ書き、2距離目(50m、3射×4エンド)の1射目に1本書いて、分析で開く。
  async function openFiltered() {
    const view = await renderScorecard({
      prepare: (ledger) => {
        const roundId = createRound(ledger);
        ledger.records.addDistance(roundId);
        const [, second] = distancesOf(ledger.records);
        ledger.records.changeDistance(roundId, second.id, {
          distance: 50,
          config: {
            totalEnds: 4,
            arrowsPerEnd: 3,
            targetFaceId: second.target_face_id,
          },
        });
        const first = cellOf(ledger.records, 1, 1);
        write(ledger.records, first, "X");
        write(ledger.records, { ...first, shotNumber: 2 }, "8");
        write(ledger.records, { ...first, endNumber: 2 }, "9");
        write(ledger.records, { ...first, endNumber: 2, shotNumber: 2 }, "M");
        write(ledger.records, cellOf(ledger.records, 2, 1), "7");
      },
    });
    await toAnalysis(view.user);
    return view;
  }

  const filter = (name: "analysisShotNumber" | "analysisEnd") =>
    within(screen.getByRole("radiogroup", { name: t(name) }));

  async function pick(
    user: User,
    name: "analysisShotNumber" | "analysisEnd",
    option: string,
  ) {
    await user.click(filter(name).getByRole("radio", { name: option }));
  }

  const statistics = () =>
    ["total", "average", "deviation"].map(
      (id) => screen.getByTestId(`analysis-${id}`).textContent,
    );

  const statisticsOf = (count: number, average: string, deviation: string) => [
    arrows(count),
    `${t("scoreAverage")}${average}`,
    `${t("analysisDeviation")}${deviation}`,
  ];

  it("はじめは射順もエンドも「全」で、選択肢は対象の距離の構成までである", async () => {
    // Given

    // When
    await openFiltered();

    // Then
    for (const name of ["analysisShotNumber", "analysisEnd"] as const) {
      expect(
        filter(name).getByRole("radio", { name: t("analysisAll") }),
      ).toBeChecked();
      expect(filter(name).getAllByRole("radio")).toHaveLength(7);
    }
    expect(statistics()).toEqual(statisticsOf(4, "6.75", "3.96"));
  });

  it.each([
    ["射順の1", "1", null, statisticsOf(2, "9.50", "0.50")],
    ["エンドの2", null, "2", statisticsOf(2, "4.50", "4.50")],
    ["射順の2とエンドの2の両方", "2", "2", statisticsOf(1, "0.00", "0.00")],
  ])(
    "%sを選ぶと、当てはまる矢だけでグラフと射数・平均・標準偏差を求める",
    async (_label, shotNumber, endNumber, expected) => {
      // Given
      const { user } = await openFiltered();

      // When
      if (shotNumber) await pick(user, "analysisShotNumber", shotNumber);
      if (endNumber) await pick(user, "analysisEnd", endNumber);

      // Then
      expect(statistics()).toEqual(expected);
      expect(barLabel("8")).toBe("");
    },
  );

  it("当てはまる矢が無ければ、射数を0、平均と標準偏差を「-」にして、棒を置かず、選び直せる", async () => {
    // Given
    const { user } = await openFiltered();

    // When
    await pick(user, "analysisShotNumber", "3");

    // Then
    expect(statistics()).toEqual(statisticsOf(0, "-", "-"));
    expect(barLabel("X")).toBe("");
    expect(
      filter("analysisShotNumber").getByRole("radio", { name: "1" }),
    ).toBeEnabled();
  });

  it("選んだ番号はタブをまたいで保ち、その距離に無い番号は「全」として扱う", async () => {
    // Given
    const { user } = await openFiltered();
    await pick(user, "analysisShotNumber", "5");

    // When
    await user.click(screen.getByRole("tab", { name: distanceTab(2, "50m") }));

    // Then
    expect(
      filter("analysisShotNumber").getByRole("radio", {
        name: t("analysisAll"),
      }),
    ).toBeChecked();
    expect(total()).toHaveTextContent(arrows(1));
    await user.click(screen.getByRole("tab", { name: distanceTab(1, "70m") }));
    expect(
      filter("analysisShotNumber").getByRole("radio", { name: "5" }),
    ).toBeChecked();
  });

  it("条件では、含む距離の同じ番号の矢を合わせ、小計のみの距離の構成は選択肢に含めない", async () => {
    // Given
    const view = await renderScorecard({
      prepare: (ledger) => {
        const roundId = createRound(ledger);
        ledger.records.addDistance(roundId);
        ledger.records.addDistance(roundId);
        const [, , third] = distancesOf(ledger.records);
        ledger.records.changeDistance(roundId, third.id, {
          config: {
            totalEnds: 12,
            arrowsPerEnd: 3,
            targetFaceId: third.target_face_id,
          },
        });
        ledger.records.changeDistance(roundId, third.id, { mode: "total" });
        write(ledger.records, cellOf(ledger.records, 1, 1), "9");
        write(ledger.records, cellOf(ledger.records, 2, 1), "7");
        write(ledger.records, cellOf(ledger.records, 2, 2), "5");
      },
    });
    await toAnalysis(view.user);
    await choose(view.user, t("analysisUnit.combination"));

    // When
    await pick(view.user, "analysisShotNumber", "1");

    // Then
    expect(statistics()).toEqual(statisticsOf(2, "8.00", "1.00"));
    expect(filter("analysisEnd").getAllByRole("radio")).toHaveLength(7);
  });
});

describe("分布を表示できないとき", () => {
  it("対象に数える矢が無ければ、記録が無いことを示し、エンドと射順の選択は置いたままにする", async () => {
    // Given
    const { user } = await openWith([{}]);

    // When
    await toAnalysis(user);

    // Then
    expect(screen.getByText(t("analysisNoShots"))).toBeInTheDocument();
    expect(screen.queryByTestId("analysis-row-M")).toBeNull();
    for (const name of ["analysisEnd", "analysisShotNumber"] as const) {
      expect(
        screen.getByRole("radiogroup", { name: t(name) }),
      ).toBeInTheDocument();
    }
  });

  it("小計のみの距離は、分析できないことを示し、エンドと射順の選択を置かない", async () => {
    // Given
    const { user } = await openWith([{ changes: { mode: "total" } }]);

    // When
    await toAnalysis(user);

    // Then
    expect(screen.getByText(t("analysisTotalOnly"))).toBeInTheDocument();
    expect(screen.queryByTestId("analysis-row-M")).toBeNull();
    for (const name of ["analysisEnd", "analysisShotNumber"] as const) {
      expect(screen.queryByRole("radiogroup", { name: t(name) })).toBeNull();
    }
  });

  it("小計のみの距離を含む条件は、素点の分布と、含まないことを示す", async () => {
    // Given
    const { user } = await openWith([
      { scores: ["9"] },
      { changes: { mode: "total" } },
    ]);
    await toAnalysis(user);

    // When
    await choose(user, t("analysisUnit.combination"));

    // Then
    expect(total()).toHaveTextContent(arrows(1));
    expect(screen.getByText(t("analysisTotalExcluded"))).toBeInTheDocument();
  });

  it("的の情報が無い対象は、的を取得できないことを示す", async () => {
    // Given
    const { user } = await openServer(
      serverRound({ id: SERVER_ROUND_ID, faceId: "unknown-face" }),
    );

    // When
    await toAnalysis(user);

    // Then
    const distribution = screen.getByTestId("analysis-distribution");
    expect(
      within(distribution).getByText(t("targetFaceMissing")),
    ).toBeInTheDocument();
  });
});

describe("分析の射手", () => {
  // 射手1が9を2本、射手2が8を1本書いたラウンドを、分析で開く。
  async function openTwoShooters() {
    const view = await renderScorecard({
      prepare: (ledger) => {
        createRound(ledger);
        write(ledger.records, cellOf(ledger.records, 1, 1), "9");
        write(ledger.records, cellOf(ledger.records, 1, 2), "9");
        write(ledger.records, cellOf(ledger.records, 1, 3), "8", 2);
      },
    });
    await toAnalysis(view.user);
    return view;
  }

  const shooterField = () =>
    screen.getByRole("combobox", { name: t("analysisShooterLabel") });

  async function chooseShooter(user: User, number: number) {
    await user.click(shooterField());
    await user.click(
      await screen.findByRole("option", {
        name: t("shooterLabel", { number: String(number) }),
      }),
    );
  }

  it("矢の射手が1人なら、射手の欄を出さない", async () => {
    // Given
    const { user } = await openWith([{ scores: ["9"] }]);

    // When
    await toAnalysis(user);

    // Then
    expect(
      screen.queryByRole("combobox", { name: t("analysisShooterLabel") }),
    ).toBeNull();
  });

  it("矢の射手が2人なら、はじめは「指定なし」で全員の矢を数える", async () => {
    // Given

    // When
    await openTwoShooters();

    // Then
    expect(shooterField()).toHaveTextContent(t("analysisShooterNone"));
    expect(total()).toHaveTextContent(arrows(3));
  });

  it("番号を選ぶと、その射手の矢だけを数え、次に記録する射手は変わらない", async () => {
    // Given
    const { user } = await openTwoShooters();
    const recording = () =>
      screen.getByRole("combobox", { name: t("shooterSelectLabel") });

    // When
    await chooseShooter(user, 2);

    // Then
    expect(total()).toHaveTextContent(arrows(1));
    expect(barLabel("8")).toBe("1");
    await toRecord(user);
    expect(recording()).toHaveTextContent(t("shooterLabel", { number: "1" }));
  });

  it("選んだ射手の矢が無くなると、「指定なし」に戻る", async () => {
    // Given
    const { user, records } = await openTwoShooters();
    await chooseShooter(user, 2);

    // When
    act(() => {
      records.setShot(CREATED_ROUND_ID, cellOf(records, 1, 3), null);
    });

    // Then
    expect(total()).toHaveTextContent(arrows(2));
    expect(
      screen.queryByRole("combobox", { name: t("analysisShooterLabel") }),
    ).toBeNull();
  });

  it("サインインしている利用者の番号があっても、はじめは「指定なし」である", async () => {
    // Given
    const round = serverRound({
      id: SERVER_ROUND_ID,
      owners: [USER, OTHER_USER],
      shots: [1, 2].map((shooterNumber) => ({
        end_number: 1,
        shot_number: shooterNumber,
        shooter_number: shooterNumber,
        score_str: "9",
        score_int: 9,
      })),
    });
    const { user } = await openServer(round);

    // When
    await toAnalysis(user);

    // Then
    expect(shooterField()).toHaveTextContent(t("analysisShooterNone"));
    expect(total()).toHaveTextContent(arrows(2));
  });
});
