import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { DistanceListItem, RoundListItem } from "@/rounds";
import {
  distanceListItem,
  roundListItem,
} from "@/rounds/parts/card-items-test-helpers";
import { seedTargetFace } from "@/rounds/rules/target-face-test-helpers";
import { installFakeViewport } from "@/shell/fake-viewport-test-helpers";
import {
  installFakeIntersectionObserver,
  setupScreen,
} from "./history-screen-test-helpers";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryDistanceRow,
  type HistoryInput,
} from "./input";
import type { HistoryListItem, HistoryPage } from "./list";
import { fakeSearchParams } from "./search-params-test-helpers";

const suspense = vi.hoisted(() => ({ pending: null as Promise<void> | null }));

vi.mock("next/navigation", async () => {
  const { fakeSearchParams: fake } = await import(
    "./search-params-test-helpers"
  );
  return {
    useSearchParams: () => {
      if (suspense.pending) throw suspense.pending;
      return fake.useSearchParams();
    },
  };
});

const roundsText = translatorFor("rounds");
const sharedText = translatorFor("shared");

// 取得の結果は、本物の手続きの関数を差し替えて決める。ラウンドの能力(端末の記録、削除、外れる)は本物の生成物である。
let rig: Awaited<ReturnType<typeof setupScreen>>;
let viewport: ReturnType<typeof installFakeViewport>;
let intersection: ReturnType<typeof installFakeIntersectionObserver>;

const loadList = () => rig.loadPage;
const loadPeople = () => rig.loadPeople;

// 続きは既定では無い。
function loaded(
  items: HistoryListItem[],
  overrides: Partial<HistoryPage> = {},
): HistoryPage {
  return { items, after: null, ...overrides };
}

function renderHistory() {
  return rig.renderScreen();
}

function roundItem(
  id: string,
  name: string,
  overrides: Partial<RoundListItem> = {},
): RoundListItem {
  return roundListItem({ id, name, total: 0, ...overrides });
}

const completed: RoundListItem[] = [
  roundItem("round-1", "午前練習", { roundDate: "2026-09-15", total: 300 }),
  roundItem("round-2", "午後練習", { roundDate: "2026-09-16", total: 280 }),
];

// サーバーが返す並び。実施日の順でも得点の順でもなく、端末が並べ直さないことを見分けられる。
const varied: RoundListItem[] = [
  roundItem("round-3", "夜練習", { roundDate: "2026-09-17", total: 340 }),
  roundItem("round-1", "午前練習", { roundDate: "2026-09-15", total: 300 }),
  roundItem("round-4", "朝練習", { roundDate: "2026-09-10", total: 200 }),
  roundItem("round-2", "午後練習", { roundDate: "2026-09-16", total: 280 }),
];
const VARIED_NAMES = ["夜練習", "午前練習", "朝練習", "午後練習"];

// サーバーが返す距離単位の並び。同じラウンドの距離を離して置き、端末が並べ直さないことを見分けられる。
const distances: DistanceListItem[] = [
  distanceListItem({ id: "d-1", roundId: "round-1", distance: 30, total: 320 }),
  distanceListItem({
    id: "d-2",
    roundId: "round-2",
    name: "午後練習",
    total: 0,
  }),
  distanceListItem({ id: "d-3", roundId: "round-1", total: 300 }),
];

function shownNames(): (string | undefined)[] {
  return screen
    .queryAllByRole("listitem", { hidden: true })
    .map(
      (listItem) =>
        varied.find((round) => listItem.textContent?.includes(round.name))
          ?.name,
    );
}

// 描画の前に、適用した条件を記憶へ書く。
function remember(input: Partial<HistoryInput>) {
  rig.history.writeInput({ ...DEFAULT_HISTORY_INPUT, ...input });
}

// 記憶した条件(書いていなければ初期の条件)。
const memory = { stored: () => rig.history.readInput() };

const input = (overrides: Partial<HistoryInput> = {}): HistoryInput => ({
  ...DEFAULT_HISTORY_INPUT,
  ...overrides,
});

function fetchResolves(
  items: HistoryListItem[],
  overrides: Partial<HistoryPage> = {},
) {
  loadList().mockResolvedValue({
    status: "ok",
    data: loaded(items, overrides),
  });
}

function expectLastFetch(overrides: Partial<HistoryInput> = {}) {
  expect(loadList()).toHaveBeenLastCalledWith(input(overrides), null);
}

// 保存した的の一覧。公式の的の実データで、屋外・インドアが混ざる。
const OUTDOOR_FACE = seedTargetFace("A1");
const INDOOR_FACE = seedTargetFace("B1");
const FACES = [OUTDOOR_FACE, INDOOR_FACE];

// 端末に的の一覧を写した準備に替える(記憶した条件は保つ)。
async function withSavedFaces() {
  cleanup();
  rig = await setupScreen({ faces: FACES });
  loadList().mockReturnValue(new Promise(() => {}));
  rig.connectivity.goOffline();
}

function distanceRow(
  distance: number,
  targetFaceId: string | null = null,
): HistoryDistanceRow {
  return { distance, targetFaceId };
}

const toggle = () => screen.getByTestId("history-controls-toggle");
const panel = () =>
  screen.queryByRole("region", { name: roundsText("historyFilterTitle") });
const dateInput = (field: "dateFrom" | "dateTo") =>
  screen.getByTestId(`history-filter-${field}`);
const dialogDistance = () =>
  screen.getByTestId("history-distance-dialog-distance");
const confirmButton = () =>
  screen.getByTestId("history-distance-dialog-confirm");
const summaries = () =>
  screen.queryAllByTestId(/^history-filter-distance-\d+$/);

const FORMAT_TEST_ID = "history-filter-format";
const BOW_TYPE_TEST_ID = "history-filter-bow-type";
const DATE_DIRECTION_TEST_ID = "history-sort-date-direction";
const SCORE_DIRECTION_TEST_ID = "history-sort-score-direction";

// 表示単位の選択肢。
function unitRadio(unit: "round" | "distance") {
  return screen.getByRole("radio", {
    name: roundsText(
      unit === "round" ? "historyUnitRound" : "historyUnitDistance",
    ),
  });
}

// 種別・弓種などの選択欄を開き、名前の選択肢を選ぶ。
async function chooseFilter(
  user: ReturnType<typeof userEvent.setup>,
  testId: string,
  optionName: string,
) {
  await user.click(screen.getByTestId(testId));
  await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeNull());
  await user.click(
    within(screen.getByRole("listbox")).getByRole("option", {
      name: optionName,
    }),
  );
}

// 選択欄のトリガーに表示されている選択中の項目。
function selectedOf(testId: string) {
  return screen.getByTestId(testId).textContent;
}

// 右上のフィルターのアイコンを押して、パネルを開く。
async function openFilter(user: ReturnType<typeof userEvent.setup>) {
  await user.click(toggle());
  await waitFor(() => expect(panel()).not.toBeNull());
}

// 一覧を表示してから、パネルを開く。
async function renderOpenedHistory() {
  fetchResolves(varied);
  renderHistory();
  await waitFor(() => expect(screen.queryByText("夜練習")).not.toBeNull());
  const user = userEvent.setup();
  await openFilter(user);
  return user;
}

// 操作行はパネルの中に1つだけある。
function filterAction(action: "apply" | "reset") {
  return screen.getByTestId(`history-controls-${action}`);
}

async function applyFilter() {
  await act(async () => {
    fireEvent.click(filterAction("apply"));
  });
}

// 条件のタグの「×」。「×」の名前はどのタグも同じため、並ぶタグの文字で選ぶ。
function queryTagRemove(tag: string) {
  return (
    screen
      .queryAllByRole("button", { name: roundsText("historyTagRemove") })
      .find((button) => button.parentElement?.textContent === tag) ?? null
  );
}

async function removeTag(
  user: ReturnType<typeof userEvent.setup>,
  tag: string,
) {
  const button = queryTagRemove(tag);
  if (!button) throw new Error(`tag not found: ${tag}`);
  await user.click(button);
}

async function waitForDistanceDialogClosed() {
  await waitFor(() =>
    expect(screen.queryByTestId("history-distance-dialog-confirm")).toBeNull(),
  );
}

// 開いているダイアログに距離を入れて、確定のボタンを押し、閉じるまで待つ。
async function confirmDistanceDialog(
  user: ReturnType<typeof userEvent.setup>,
  distance: string,
) {
  await user.type(dialogDistance(), distance);
  await user.click(confirmButton());
  await waitForDistanceDialogClosed();
}

async function addDistance(
  user: ReturnType<typeof userEvent.setup>,
  distance: string,
) {
  await user.click(screen.getByTestId("history-filter-distance-add"));
  await confirmDistanceDialog(user, distance);
}

async function selectDistance(
  user: ReturnType<typeof userEvent.setup>,
  distance: string,
) {
  await user.click(screen.getByTestId("history-filter-distance-select"));
  await confirmDistanceDialog(user, distance);
}

async function openRoundMenu(
  user: ReturnType<typeof userEvent.setup>,
  roundName: string,
) {
  const item = screen.getByText(roundName).closest("li");
  if (!item) throw new Error(`round item not found: ${roundName}`);
  await user.click(within(item).getByTestId("round-menu-trigger"));
}

beforeEach(async () => {
  sessionStorage.clear();
  localStorage.clear();
  viewport = installFakeViewport();
  rig = await setupScreen();
  loadList().mockReturnValue(new Promise(() => {}));
  // offlineの結果が返る状況は通信が切れている(切れていないと、すぐ再取得する)。
  rig.connectivity.goOffline();
  // jsdomには交差の判定が無いため、偽物で末尾が近づいたことを起こす。
  intersection = installFakeIntersectionObserver();
});

afterEach(() => {
  cleanup();
  viewport.restore();
  suspense.pending = null;
  fakeSearchParams.reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("HistoryScreen", () => {
  describe("見出し", () => {
    it("Suspense待機中も「点数一覧」の見出しを表示し、取得もフィルターのボタンも出さない", () => {
      // Given
      suspense.pending = new Promise(() => {});

      // When
      renderHistory();

      // Then
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        /^点数一覧$/,
      );
      expect(screen.queryByTestId("history-controls-toggle")).toBeNull();
      expect(loadList()).not.toHaveBeenCalled();
    });
  });

  describe("履歴の表示", () => {
    it("表示を始めると先頭のページを1回取得し、完了のラウンドをカードで表示する", async () => {
      // Given
      fetchResolves(completed);

      // When
      renderHistory();

      // Then
      expect(await screen.findByText("午前練習")).toBeInTheDocument();
      expect(loadList()).toHaveBeenCalledExactlyOnceWith(
        DEFAULT_HISTORY_INPUT,
        null,
      );
      expect(screen.getByText("午後練習")).toBeInTheDocument();
      expect(screen.getByText("2026/09/15")).toBeInTheDocument();
      expect(screen.getByText("午前練習").closest("li")?.textContent).toMatch(
        /300$/,
      );
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("水和の後に、画面の枠に目印(data-hydrated)を付ける", async () => {
      // Given
      fetchResolves(completed);

      // When
      renderHistory();

      // Then
      await screen.findByText("午前練習");
      expect(document.querySelector('[data-hydrated="true"]')).not.toBeNull();
    });

    it("0件のときは、カードがなく、0件の文言だけを表示する", async () => {
      // Given
      fetchResolves([]);

      // When
      renderHistory();

      // Then
      expect(
        await screen.findByText("該当するラウンドがありません"),
      ).toBeInTheDocument();
      expect(screen.queryAllByRole("listitem")).toHaveLength(0);
      expect(screen.queryByText(roundsText("historyEnd"))).toBeNull();
    });

    it.each([
      ["round", null, false],
      ["distance", "team-1", true],
    ] as const)(
      "%s単位で、選んだチームが%sなら、所有者の名前の列を出す(%s)",
      async (unit, teamId, shown) => {
        // Given
        remember({ unit, teamId, ownerIds: teamId ? ["user-1"] : [] });
        fetchResolves([
          unit === "round"
            ? roundItem("round-1", "午前練習", { ownerNames: ["上田"] })
            : distanceListItem({ name: "午前練習", ownerNames: ["上田"] }),
        ]);

        // When
        renderHistory();
        await screen.findByText("午前練習");

        // Then
        expect(screen.queryByText("上田") !== null).toBe(shown);
      },
    );
  });

  describe("フィルターのパネル", () => {
    it("ヘッダーのボタンで開閉し、開閉状態と操作対象のregionを参照でき、フォーカスはボタンに残る", async () => {
      // Given
      fetchResolves(varied);
      renderHistory();
      await screen.findByText("夜練習");
      const expandedBefore = toggle().getAttribute("aria-expanded");
      const user = userEvent.setup();

      // When
      await openFilter(user);

      // Then
      expect(expandedBefore).toBe("false");
      const region = panel();
      expect(region).not.toBeNull();
      expect(toggle()).toHaveAttribute("aria-expanded", "true");
      expect(toggle()).toHaveAttribute("aria-controls", region?.id);
      expect(toggle()).toHaveFocus();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("閉じている間は、領域が不活性で支援技術から隠れ、開くと戻る", async () => {
      // Given
      fetchResolves(varied);
      renderHistory();
      await screen.findByText("夜練習");
      const closed = document.querySelector(
        `section[aria-label="${roundsText("historyFilterTitle")}"]`,
      ) as HTMLElement;
      const closedState = {
        inert: closed.hasAttribute("inert"),
        hidden: closed.getAttribute("aria-hidden"),
      };

      // When
      await openFilter(userEvent.setup());

      // Then
      expect(closedState).toEqual({ inert: true, hidden: "true" });
      expect(panel()).not.toHaveAttribute("inert");
      expect(panel()).toHaveAttribute("aria-hidden", "false");
    });

    it("初期値は、種別・弓種が指定なし、日付順が新しい順、得点順が指定なし、表示単位が「ラウンド」で、各欄が項目名を持つ", async () => {
      // When
      await renderOpenedHistory();

      // Then
      expect(selectedOf(FORMAT_TEST_ID)).toBe(roundsText("historyFilterNone"));
      expect(selectedOf(BOW_TYPE_TEST_ID)).toBe(
        roundsText("historyFilterNone"),
      );
      expect(selectedOf(DATE_DIRECTION_TEST_ID)).toBe(
        roundsText("historyDateDirection.desc"),
      );
      expect(selectedOf(SCORE_DIRECTION_TEST_ID)).toBe(
        roundsText("historyFilterNone"),
      );
      expect(unitRadio("round")).toHaveAttribute("aria-checked", "true");
      for (const name of [
        "roundConfigFormat",
        "roundConfigBowType",
        "historyFilterDateDirection",
        "historyFilterScoreDirection",
        "historyFilterDateFrom",
        "historyFilterDateTo",
      ] as const) {
        expect(screen.getByLabelText(roundsText(name))).toBeInTheDocument();
      }
    });

    describe("閉じる", () => {
      it("ボタンを再び押すと、取得も記憶もせずに閉じ、開き直すと下書きとエラーは適用済みの条件から作り直される", async () => {
        // Given
        const user = await renderOpenedHistory();
        await chooseFilter(
          user,
          FORMAT_TEST_ID,
          roundsText("formatOption.indoor"),
        );
        fireEvent.change(dateInput("dateFrom"), {
          target: { value: "2026-12-31" },
        });
        fireEvent.change(dateInput("dateTo"), {
          target: { value: "2026-01-01" },
        });
        await applyFilter();
        const requests = [...loadList().mock.calls];

        // When
        await user.click(toggle());
        const closed = panel();
        await openFilter(user);

        // Then
        expect(closed).toBeNull();
        expect(loadList().mock.calls).toEqual(requests);
        expect(memory.stored()).toEqual(DEFAULT_HISTORY_INPUT);
        expect(selectedOf(FORMAT_TEST_ID)).toBe(
          roundsText("historyFilterNone"),
        );
        expect(dateInput("dateFrom")).toHaveValue("");
        expect(screen.queryByRole("alert")).toBeNull();
      });

      it.each([
        ["入力欄", () => dateInput("dateFrom")],
        ["操作行", () => filterAction("apply")],
      ])("パネルの%s内のEscで閉じる", async (_place, target) => {
        // Given
        await renderOpenedHistory();

        // When
        fireEvent.keyDown(target(), { key: "Escape" });

        // Then
        expect(panel()).toBeNull();
        expect(toggle()).toHaveAttribute("aria-expanded", "false");
      });

      it("開いた直後に、フォーカスを動かさずにEscを押すと閉じる", async () => {
        // Given
        const user = await renderOpenedHistory();
        expect(toggle()).toHaveFocus();

        // When
        await user.keyboard("{Escape}");

        // Then
        expect(panel()).toBeNull();
        expect(toggle()).toHaveAttribute("aria-expanded", "false");
      });

      it("開いているときの一覧の中のEscでは閉じない", async () => {
        // Given
        await renderOpenedHistory();

        // When
        fireEvent.keyDown(screen.getByRole("main"), { key: "Escape" });

        // Then
        expect(panel()).toBeInTheDocument();
      });

      it("閉じているときのヘッダーのボタンのEscでは開かない", async () => {
        // Given
        fetchResolves(varied);
        renderHistory();
        await screen.findByText("夜練習");

        // When
        fireEvent.keyDown(toggle(), { key: "Escape" });

        // Then
        expect(panel()).toBeNull();
        expect(toggle()).toHaveAttribute("aria-expanded", "false");
      });

      it("処理済みのEscでは閉じない", async () => {
        // Given
        await renderOpenedHistory();
        const event = new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        });
        event.preventDefault();

        const onToggle = new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        });
        onToggle.preventDefault();

        // When
        fireEvent(dateInput("dateFrom"), event);
        fireEvent(toggle(), onToggle);

        // Then
        expect(panel()).toBeInTheDocument();
      });

      it("種別の選択肢のEscは選択肢だけを閉じて、編集中の値を保つ", async () => {
        // Given
        const user = await renderOpenedHistory();
        await chooseFilter(
          user,
          BOW_TYPE_TEST_ID,
          roundsText("bowTypeOption.compound"),
        );
        await user.click(screen.getByTestId(FORMAT_TEST_ID));
        await screen.findAllByRole("option");

        // When
        await user.keyboard("{Escape}");

        // Then
        await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
        expect(panel()).toBeInTheDocument();
        expect(selectedOf(BOW_TYPE_TEST_ID)).toBe(
          roundsText("bowTypeOption.compound"),
        );
      });
    });

    describe("検索", () => {
      it("変えた値は検索を押すまで取得せず、検索すると、その条件で先頭から取得し、記憶へ書き、縦長では閉じる", async () => {
        // Given
        const user = await renderOpenedHistory();
        await chooseFilter(
          user,
          FORMAT_TEST_ID,
          roundsText("formatOption.indoor"),
        );
        await chooseFilter(
          user,
          SCORE_DIRECTION_TEST_ID,
          roundsText("historyScoreDirection.desc"),
        );
        await chooseFilter(
          user,
          DATE_DIRECTION_TEST_ID,
          roundsText("historyDateDirection.asc"),
        );
        const fetchesBefore = loadList().mock.calls.length;
        const namesBefore = shownNames();

        // When
        await applyFilter();

        // Then
        expect(fetchesBefore).toBe(1);
        expect(namesBefore).toEqual(VARIED_NAMES);
        const applied = input({
          format: "indoor",
          scoreDirection: "desc",
          dateDirection: "asc",
        });
        expect(loadList()).toHaveBeenLastCalledWith(applied, null);
        expect(memory.stored()).toEqual(applied);
        expect(panel()).toBeNull();
      });

      it("横長で検索すると、開いたまま下書きを保ち、条件を確定する", async () => {
        // Given
        viewport.setLandscape(true);
        const user = await renderOpenedHistory();
        await chooseFilter(
          user,
          FORMAT_TEST_ID,
          roundsText("formatOption.indoor"),
        );

        // When
        await applyFilter();

        // Then
        expect(panel()).toBeInTheDocument();
        expect(selectedOf(FORMAT_TEST_ID)).toBe(
          roundsText("formatOption.indoor"),
        );
        expectLastFetch({ format: "indoor" });
      });

      it("検索後の開閉は、検索を押した時点の向きで決まる", async () => {
        // Given
        viewport.setLandscape(true);
        await renderOpenedHistory();
        act(() => viewport.setLandscape(false));

        // When
        await applyFilter();

        // Then
        expect(panel()).toBeNull();
      });

      it("期間を入れて検索すると、その期間で取得し、空にすると指定なしに戻る", async () => {
        // Given
        viewport.setLandscape(true);
        await renderOpenedHistory();
        fireEvent.change(dateInput("dateFrom"), {
          target: { value: "2026-01-01" },
        });
        fireEvent.change(dateInput("dateTo"), {
          target: { value: "2026-12-31" },
        });
        await applyFilter();
        const ranged = [...(loadList().mock.calls.at(-1) ?? [])];

        // When
        fireEvent.change(dateInput("dateFrom"), { target: { value: "" } });
        await applyFilter();

        // Then
        expect(ranged).toEqual([
          input({ dateFrom: "2026-01-01", dateTo: "2026-12-31" }),
          null,
        ]);
        expectLastFetch({ dateTo: "2026-12-31" });
      });

      it("開始日が終了日より後なら、エラーを出し、閉じず、取得も記憶もしない。直して検索するとエラーが消えて確定する", async () => {
        // Given
        await renderOpenedHistory();
        fireEvent.change(dateInput("dateFrom"), {
          target: { value: "2026-12-31" },
        });
        fireEvent.change(dateInput("dateTo"), {
          target: { value: "2026-01-01" },
        });

        // When
        await applyFilter();
        const error = screen.queryByTestId("history-filter-error-dateOrder");
        const invalid = dateInput("dateFrom").getAttribute("aria-invalid");
        const requests = loadList().mock.calls.length;
        const stored = memory.stored();
        fireEvent.change(dateInput("dateTo"), {
          target: { value: "2027-01-01" },
        });
        await applyFilter();

        // Then
        expect(error).toHaveTextContent(
          roundsText("historyFilterDateOrderError"),
        );
        expect(invalid).toBe("true");
        expect(requests).toBe(1);
        expect(stored).toEqual(DEFAULT_HISTORY_INPUT);
        expect(
          screen.queryByTestId("history-filter-error-dateOrder"),
        ).toBeNull();
        expectLastFetch({ dateFrom: "2026-12-31", dateTo: "2027-01-01" });
      });

      it("開始日と終了日が同じ日なら、エラーにせず、その期間で取得する", async () => {
        // Given
        await renderOpenedHistory();
        fireEvent.change(dateInput("dateFrom"), {
          target: { value: "2026-06-15" },
        });
        fireEvent.change(dateInput("dateTo"), {
          target: { value: "2026-06-15" },
        });

        // When
        await applyFilter();

        // Then
        expect(
          screen.queryByTestId("history-filter-error-dateOrder"),
        ).toBeNull();
        expectLastFetch({ dateFrom: "2026-06-15", dateTo: "2026-06-15" });
      });

      it("リセットすると下書きが既定に戻り、閉じず、検索すると既定の条件で取得する", async () => {
        // Given
        viewport.setLandscape(true);
        remember({ format: "indoor", distances: [distanceRow(50)] });
        const user = await renderOpenedHistory();
        const requests = loadList().mock.calls.length;

        // When
        await user.click(filterAction("reset"));
        const afterReset = {
          format: selectedOf(FORMAT_TEST_ID),
          summaries: summaries().length,
          panel: panel() !== null,
          fetches: loadList().mock.calls.length,
        };
        await applyFilter();

        // Then
        expect(afterReset).toEqual({
          format: roundsText("historyFilterNone"),
          summaries: 0,
          panel: true,
          fetches: requests,
        });
        expectLastFetch();
        expect(memory.stored()).toEqual(DEFAULT_HISTORY_INPUT);
      });
    });

    describe("保持", () => {
      it("記憶した条件で取得し、パネルは閉じていて、開くと各欄にその値が出る", async () => {
        // Given
        remember({
          format: "indoor",
          bowType: "compound",
          dateDirection: "asc",
          scoreDirection: "desc",
          dateFrom: "2026-01-01",
        });

        // When
        const user = userEvent.setup();
        fetchResolves(varied);
        renderHistory();
        await screen.findByText("夜練習");
        const closed = panel();
        await openFilter(user);

        // Then
        expect(closed).toBeNull();
        expectLastFetch({
          format: "indoor",
          bowType: "compound",
          dateDirection: "asc",
          scoreDirection: "desc",
          dateFrom: "2026-01-01",
        });
        expect(selectedOf(FORMAT_TEST_ID)).toBe(
          roundsText("formatOption.indoor"),
        );
        expect(selectedOf(BOW_TYPE_TEST_ID)).toBe(
          roundsText("bowTypeOption.compound"),
        );
        expect(selectedOf(DATE_DIRECTION_TEST_ID)).toBe(
          roundsText("historyDateDirection.asc"),
        );
        expect(selectedOf(SCORE_DIRECTION_TEST_ID)).toBe(
          roundsText("historyScoreDirection.desc"),
        );
        expect(dateInput("dateFrom")).toHaveValue("2026-01-01");
      });
    });
  });

  describe("ラウンド構成", () => {
    async function renderWithDistances(
      rows: HistoryDistanceRow[] = [],
      overrides: Partial<HistoryInput> = {},
    ) {
      viewport.setLandscape(true);
      remember({ ...overrides, distances: rows });
      return renderOpenedHistory();
    }

    it("「距離を追加」は、欄が空で的が「指定なし」のダイアログを「決定」で開き、削除のボタンは無い", async () => {
      // Given
      const user = await renderWithDistances();

      // When
      await user.click(screen.getByTestId("history-filter-distance-add"));

      // Then
      expect(summaries()).toEqual([]);
      expect(dialogDistance()).toHaveValue("");
      expect(
        screen.getByTestId("history-distance-dialog-target"),
      ).toHaveTextContent(roundsText("historyFilterNone"));
      expect(confirmButton()).toHaveTextContent(
        roundsText("historyDistanceDecide"),
      );
      expect(screen.queryByTestId("history-distance-dialog-delete")).toBeNull();
    });

    it("距離を追加すると、タイルが出て、検索までは取得も記憶もせず、検索すると追加の順のラウンド構成で取得する", async () => {
      // Given
      const user = await renderWithDistances();

      // When
      await addDistance(user, "50");
      await addDistance(user, "30");
      const tiles = summaries().map((tile) => tile.textContent);
      const fetches = loadList().mock.calls.length;
      await applyFilter();

      // Then
      expect(tiles).toEqual(["50m", "30m"]);
      expect(fetches).toBe(1);
      expectLastFetch({ distances: [distanceRow(50), distanceRow(30)] });
      expect(memory.stored().distances).toEqual([
        distanceRow(50),
        distanceRow(30),
      ]);
    });

    it("不正な距離で確定すると、閉じずにエラーを出し、直して確定すると閉じる", async () => {
      // Given
      const user = await renderWithDistances();
      await user.click(screen.getByTestId("history-filter-distance-add"));
      await user.type(dialogDistance(), "abc");

      // When
      await user.click(confirmButton());
      const error = screen.queryByTestId(
        "history-distance-dialog-error-distanceInvalid",
      );
      await user.clear(dialogDistance());
      await confirmDistanceDialog(user, "70");

      // Then
      expect(error).toHaveTextContent(roundsText("historyDistanceError"));
      expect(summaries().map((tile) => tile.textContent)).toEqual(["70m"]);
    });

    it.each(["", "0", "101", "7.5", "-1", "1e2"])(
      "距離「%s」で確定すると、閉じずにエラーを出し、タイルを増やさない",
      async (distance) => {
        // Given
        const user = await renderWithDistances();
        await user.click(screen.getByTestId("history-filter-distance-add"));
        if (distance !== "") await user.type(dialogDistance(), distance);

        // When
        await user.click(confirmButton());

        // Then
        expect(
          screen.getByTestId("history-distance-dialog-error-distanceInvalid"),
        ).toHaveTextContent(roundsText("historyDistanceError"));
        expect(summaries()).toEqual([]);
      },
    );

    it("距離は1以上100以下の整数で、前後の空白は除いて確定する", async () => {
      // Given
      const user = await renderWithDistances();

      // When
      await addDistance(user, "1");
      await addDistance(user, "100");
      await addDistance(user, " 70 ");

      // Then
      expect(summaries().map((tile) => tile.textContent)).toEqual([
        "1m",
        "100m",
        "70m",
      ]);
    });

    it("入力して閉じると、タイルは増えず、開き直すと空の欄から始まる", async () => {
      // Given
      const user = await renderWithDistances();
      await user.click(screen.getByTestId("history-filter-distance-add"));
      await user.type(dialogDistance(), "50");

      // When
      await user.keyboard("{Escape}");
      await waitForDistanceDialogClosed();
      await user.click(screen.getByTestId("history-filter-distance-add"));

      // Then
      expect(summaries()).toEqual([]);
      expect(dialogDistance()).toHaveValue("");
      expect(toggle()).toHaveAttribute("aria-expanded", "true");
    });

    it("タイルを押すと、元の値で開き、変えて確定するとその行を置き換え、削除するとその行を除く", async () => {
      // Given
      const user = await renderWithDistances([
        distanceRow(70),
        distanceRow(50),
      ]);

      // When
      await user.click(screen.getByTestId("history-filter-distance-0"));
      const opened = (dialogDistance() as HTMLInputElement).value;
      const confirmLabel = confirmButton().textContent;
      await user.clear(dialogDistance());
      await confirmDistanceDialog(user, "60");
      await user.click(screen.getByTestId("history-filter-distance-1"));
      await user.click(
        await screen.findByTestId("history-distance-dialog-delete"),
      );
      await waitForDistanceDialogClosed();
      await applyFilter();

      // Then
      expect(opened).toBe("70");
      expect(confirmLabel).toBe(roundsText("historyDistanceDecide"));
      expectLastFetch({ distances: [distanceRow(60)] });
    });

    it("記憶した構成のタイルに、的の図を出し、一覧に無い的は「的データを取得できません」を出す", async () => {
      // Given
      await withSavedFaces();

      // When
      await renderWithDistances([
        distanceRow(70, OUTDOOR_FACE.id),
        distanceRow(50, "missing-face"),
      ]);

      // Then
      expect(
        screen.getByTestId("history-filter-distance-0").querySelector("svg"),
      ).not.toBeNull();
      expect(screen.getByTestId("history-filter-distance-1")).toHaveTextContent(
        roundsText("targetFaceMissing"),
      );
      expectLastFetch({
        distances: [
          distanceRow(70, OUTDOOR_FACE.id),
          distanceRow(50, "missing-face"),
        ],
      });
    });

    describe("的", () => {
      it("的を選んだ距離を確定して検索すると、的を含む条件で取得する", async () => {
        // Given
        await withSavedFaces();
        const user = await renderWithDistances();
        await user.click(screen.getByTestId("history-filter-distance-add"));
        await user.type(dialogDistance(), "50");
        await user.click(screen.getByTestId("history-distance-dialog-target"));
        const formatFilter = screen.getByTestId(
          "target-face-format-select",
        ).textContent;

        // When
        await user.click(
          await screen.findByTestId(`target-face-option-${OUTDOOR_FACE.id}`),
        );
        await user.click(confirmButton());
        await waitForDistanceDialogClosed();
        await applyFilter();

        // Then
        expect(formatFilter).toBe(roundsText("targetFaceFilterNone"));
        expectLastFetch({ distances: [distanceRow(50, OUTDOOR_FACE.id)] });
      });

      it("的を指定なしへ変えて確定すると、的を含まない条件になり、指定なしの押下の状態が変わる", async () => {
        // Given
        await withSavedFaces();
        const user = await renderWithDistances([
          distanceRow(50, OUTDOOR_FACE.id),
        ]);
        await user.click(screen.getByTestId("history-filter-distance-0"));
        await user.click(screen.getByTestId("history-distance-dialog-target"));
        const none = await screen.findByTestId(
          "history-distance-dialog-target-none",
        );
        const pressedBefore = none.getAttribute("aria-pressed");

        // When
        await user.click(none);
        await user.click(confirmButton());
        await waitForDistanceDialogClosed();
        await applyFilter();

        // Then
        expect(pressedBefore).toBe("false");
        expectLastFetch({ distances: [distanceRow(50)] });
      });

      it("条件の種別・弓種を選んでいるとき、的の一覧はそれに当てはまる的だけで開き、絞り込みを選び直せる", async () => {
        // Given
        await withSavedFaces();
        const user = await renderWithDistances([], {
          format: "indoor",
          bowType: "compound",
        });
        await user.click(screen.getByTestId("history-filter-distance-add"));

        // When
        await user.click(screen.getByTestId("history-distance-dialog-target"));
        await screen.findByTestId(`target-face-option-${INDOOR_FACE.id}`);
        const outdoorBefore = screen.queryByTestId(
          `target-face-option-${OUTDOOR_FACE.id}`,
        );
        await chooseFilter(
          user,
          "target-face-format-select",
          roundsText("targetFaceFilterNone"),
        );
        await chooseFilter(
          user,
          "target-face-bow-type-select",
          roundsText("targetFaceFilterNone"),
        );

        // Then
        expect(outdoorBefore).toBeNull();
        expect(
          await screen.findByTestId(`target-face-option-${OUTDOOR_FACE.id}`),
        ).toBeInTheDocument();
      });
    });
  });

  describe("距離単位", () => {
    async function renderDistanceUnit(overrides: Partial<HistoryInput> = {}) {
      viewport.setLandscape(true);
      remember({ unit: "distance", ...overrides });
      fetchResolves(distances);
      renderHistory();
      await screen.findAllByText("午前練習");
      const user = userEvent.setup();
      await openFilter(user);
      return user;
    }

    it("距離の指定は「距離を選択」のボタンで、「距離構成」の見出しが出て、ラウンド構成の欄は出ない", async () => {
      // When
      await renderDistanceUnit();

      // Then
      expect(
        screen.getByTestId("history-filter-distance-select"),
      ).toBeInTheDocument();
      expect(
        screen.getByText(roundsText("historyFilterDistanceGroup")),
      ).toBeInTheDocument();
      expect(screen.queryByTestId("history-filter-distance-add")).toBeNull();
    });

    it("「距離を選択」は削除の無いダイアログを「決定」で開き、決定すると距離のタイルに替わり、検索すると距離の指定で取得する", async () => {
      // Given
      const user = await renderDistanceUnit({ distances: [distanceRow(18)] });
      await user.click(screen.getByTestId("history-filter-distance-select"));
      const label = confirmButton().textContent;
      const deletable = screen.queryByTestId("history-distance-dialog-delete");

      // When
      await confirmDistanceDialog(user, "30");
      await applyFilter();

      // Then
      expect(label).toBe(roundsText("historyDistanceDecide"));
      expect(deletable).toBeNull();
      expect(
        screen.getByTestId("history-filter-distance-row"),
      ).toHaveTextContent("30m");
      const applied = input({
        unit: "distance",
        distances: [distanceRow(18)],
        distanceRow: distanceRow(30),
      });
      expect(loadList()).toHaveBeenLastCalledWith(applied, null);
      expect(memory.stored()).toEqual(applied);
    });

    it("選んだ距離を削除して検索すると、距離の指定なしで取得する", async () => {
      // Given
      const user = await renderDistanceUnit({ distanceRow: distanceRow(30) });
      await user.click(screen.getByTestId("history-filter-distance-row"));

      // When
      await user.click(
        await screen.findByTestId("history-distance-dialog-delete"),
      );
      await waitForDistanceDialogClosed();
      await applyFilter();

      // Then
      expect(
        screen.getByTestId("history-filter-distance-select"),
      ).toBeInTheDocument();
      expectLastFetch({ unit: "distance" });
    });

    it("単位を切り替えると欄が入れ替わり、表示していない単位の指定は下書きに残る", async () => {
      // Given
      const user = await renderOpenedHistory();
      await addDistance(user, "18");

      // When
      await user.click(unitRadio("distance"));
      await selectDistance(user, "30");
      const inDistance = {
        roundRow: screen.queryByTestId("history-filter-distance-0"),
        row: screen.getByTestId("history-filter-distance-row").textContent,
      };
      await user.click(unitRadio("round"));

      // Then
      expect(inDistance.roundRow).toBeNull();
      expect(inDistance.row).toContain("30m");
      expect(screen.getByTestId("history-filter-distance-0")).toHaveTextContent(
        "18m",
      );
      expect(screen.queryByTestId("history-filter-distance-row")).toBeNull();
      expect(
        screen.getByText(roundsText("historyFilterDistances")),
      ).toBeInTheDocument();
    });
  });

  describe("一覧の末尾", () => {
    it("続きがなく1件以上あるときは「以上です」を出す", async () => {
      // Given
      fetchResolves(completed);

      // When
      renderHistory();

      // Then
      expect(
        await screen.findByText(roundsText("historyEnd")),
      ).toBeInTheDocument();
    });

    it("続きがあるときは、以上の文言も空の文言も出さない", async () => {
      // Given
      fetchResolves(completed, { after: { v1: 1 } });

      // When
      renderHistory();
      await screen.findByText("午前練習");

      // Then
      expect(screen.queryByText(roundsText("historyEnd"))).toBeNull();
      expect(screen.queryByText(roundsText("historyEmpty"))).toBeNull();
    });

    it("端末で除いて表示が0件になっても、続きがあれば空の文言を出さない", async () => {
      // Given
      fetchResolves([completed[0]], { after: { v1: 1 } });
      const user = userEvent.setup();
      renderHistory();
      await screen.findByText("午前練習");

      // When
      await openRoundMenu(user, "午前練習");
      await user.click(await screen.findByTestId("round-delete"));
      await user.click(screen.getByTestId("confirm-dialog-confirm"));
      await waitFor(() => expect(screen.queryByText("午前練習")).toBeNull());

      // Then
      expect(screen.queryByRole("listitem")).toBeNull();
      expect(screen.queryByText(roundsText("historyEmpty"))).toBeNull();
    });

    it("末尾が近づくと、前のページが返した続きの位置で続きを取得し、取得済みの下に続けて表示する", async () => {
      // Given
      const after = { v1: -300, v2: 0, id: "round-1" };
      loadList()
        .mockResolvedValueOnce({
          status: "ok",
          data: loaded([completed[0]], { after }),
        })
        .mockResolvedValueOnce({ status: "ok", data: loaded([completed[1]]) });
      renderHistory();
      await screen.findByText("午前練習");

      // When
      await act(async () => intersection.intersect());

      // Then
      expect(await screen.findByText("午後練習")).toBeInTheDocument();
      expect(screen.getByText("午前練習")).toBeInTheDocument();
      expect(loadList()).toHaveBeenLastCalledWith(DEFAULT_HISTORY_INPUT, after);
      expect(screen.getByText(roundsText("historyEnd"))).toBeInTheDocument();
    });

    it("続きの取得中は、取得済みを残して読み込み中の表示を出す", async () => {
      // Given
      fetchResolves([completed[0]], { after: { v1: 1 } });
      renderHistory();
      await screen.findByText("午前練習");
      loadList().mockReturnValueOnce(new Promise(() => {}));

      // When
      await act(async () => intersection.intersect());

      // Then
      expect(screen.getAllByTestId("round-skeleton-row")).toHaveLength(3);
      expect(screen.getByText("午前練習")).toBeInTheDocument();
      expect(loadList()).toHaveBeenCalledTimes(2);
    });

    it("続きの取得が失敗すると、取得済みを残して失敗の文言と再試行ボタンを出し、再試行すると続きを表示する", async () => {
      // Given
      const after = { v1: 1 };
      loadList()
        .mockResolvedValueOnce({
          status: "ok",
          data: loaded([completed[0]], { after }),
        })
        .mockResolvedValueOnce({ status: "offline" })
        .mockResolvedValueOnce({ status: "error" })
        .mockResolvedValueOnce({ status: "ok", data: loaded([completed[1]]) });
      const user = userEvent.setup();
      renderHistory();
      await screen.findByText("午前練習");
      await act(async () => intersection.intersect());
      const offlineNotice =
        (await screen.findByText(sharedText("offline"))) !== null;
      await user.click(
        screen.getByRole("button", { name: sharedText("fetchRetry") }),
      );
      const failedNotice =
        (await screen.findByText(sharedText("fetchFailed"))) !== null;

      // When
      await user.click(
        screen.getByRole("button", { name: sharedText("fetchRetry") }),
      );

      // Then
      expect(offlineNotice).toBe(true);
      expect(failedNotice).toBe(true);
      expect(await screen.findByText("午後練習")).toBeInTheDocument();
      expect(screen.getByText("午前練習")).toBeInTheDocument();
      expect(loadList()).toHaveBeenLastCalledWith(DEFAULT_HISTORY_INPUT, after);
    });

    it("続きをつないだ後に離れて戻ると、取得せずに、つないだ分まで表示する", async () => {
      // Given
      loadList()
        .mockResolvedValueOnce({
          status: "ok",
          data: loaded([completed[0]], { after: { v1: 1 } }),
        })
        .mockResolvedValueOnce({ status: "ok", data: loaded([completed[1]]) });
      const { unmount } = renderHistory();
      await screen.findByText("午前練習");
      await act(async () => intersection.intersect());
      await screen.findByText("午後練習");
      unmount();

      // When
      renderHistory();

      // Then
      expect(screen.getByText("午前練習")).toBeInTheDocument();
      expect(screen.getByText("午後練習")).toBeInTheDocument();
      expect(screen.getByText(roundsText("historyEnd"))).toBeInTheDocument();
      expect(loadList()).toHaveBeenCalledTimes(2);
    });
  });

  describe("取得の状態", () => {
    it("取得中は、読み込み中の表示を出し、ラウンドも空の表示も出さない", () => {
      // When
      renderHistory();

      // Then
      expect(screen.getAllByTestId("round-skeleton-row")).toHaveLength(3);
      expect(screen.queryByRole("listitem")).toBeNull();
      expect(screen.queryByText(roundsText("historyEmpty"))).toBeNull();
    });

    it("取得の失敗の状態でも、フィルターを開いて条件を編集し、検索できる", async () => {
      // Given
      loadList().mockResolvedValue({ status: "error" });
      renderHistory();
      await screen.findByRole("button", { name: sharedText("fetchRetry") });
      const user = userEvent.setup();

      // When
      await openFilter(user);
      await chooseFilter(
        user,
        FORMAT_TEST_ID,
        roundsText("formatOption.indoor"),
      );
      await applyFilter();

      // Then
      expectLastFetch({ format: "indoor" });
    });

    it("再試行すると、同じ条件で取得し直す", async () => {
      // Given
      loadList()
        .mockResolvedValueOnce({ status: "offline" })
        .mockResolvedValueOnce({ status: "ok", data: loaded(completed) });
      const user = userEvent.setup();
      renderHistory();

      // When
      await user.click(
        await screen.findByRole("button", { name: sharedText("fetchRetry") }),
      );

      // Then
      expect(await screen.findByText("午前練習")).toBeInTheDocument();
      expect(loadList().mock.calls).toEqual([
        [DEFAULT_HISTORY_INPUT, null],
        [DEFAULT_HISTORY_INPUT, null],
      ]);
    });
  });

  describe("適用中の条件のタグ", () => {
    const indoor = () => roundsText("formatOption.indoor");
    const compound = () => roundsText("bowTypeOption.compound");

    it("フィルターを開かずに「×」を押すと、その条件だけを外して適用し、記憶へ書く", async () => {
      // Given
      remember({ format: "indoor", bowType: "compound" });
      fetchResolves(varied);
      renderHistory();
      await screen.findByText("夜練習");
      const user = userEvent.setup();

      // When
      await removeTag(user, indoor());

      // Then
      expectLastFetch({ bowType: "compound" });
      expect(memory.stored()).toEqual(input({ bowType: "compound" }));
      expect(queryTagRemove(indoor())).toBeNull();
      expect(queryTagRemove(compound())).toBeInTheDocument();
      expect(panel()).toBeNull();
    });

    it("フィルターを開いたまま「×」を押すと、開いたまま、外した後の条件から下書きを作り直す", async () => {
      // Given
      remember({ format: "indoor" });
      const user = await renderOpenedHistory();
      await chooseFilter(user, BOW_TYPE_TEST_ID, compound());

      // When
      await removeTag(user, indoor());

      // Then
      expect(panel()).toBeInTheDocument();
      expect(selectedOf(FORMAT_TEST_ID)).toBe(roundsText("historyFilterNone"));
      expect(selectedOf(BOW_TYPE_TEST_ID)).toBe(
        roundsText("historyFilterNone"),
      );
      expectLastFetch();
      expect(memory.stored()).toEqual(DEFAULT_HISTORY_INPUT);
    });
  });

  describe("ラウンドの削除", () => {
    it("確認すると、そのラウンドを削除し、ダイアログがすぐ閉じ、履歴から取り除く", async () => {
      // Given
      fetchResolves(completed);
      const user = userEvent.setup();
      renderHistory();
      await screen.findByText("午前練習");
      await openRoundMenu(user, "午前練習");
      await user.click(await screen.findByTestId("round-delete"));

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      await waitFor(() => {
        expect(screen.queryByText("午前練習")).not.toBeInTheDocument();
      });
      expect(screen.getByText("午後練習")).toBeInTheDocument();
      expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
    });

    it("削除したラウンドは、取り直しで取得が変わっても表示しない", async () => {
      // Given
      loadList()
        .mockResolvedValueOnce({ status: "ok", data: loaded(completed) })
        .mockResolvedValueOnce({ status: "offline" })
        .mockResolvedValueOnce({ status: "ok", data: loaded(completed) });
      const user = userEvent.setup();
      renderHistory();
      await screen.findByText("午前練習");
      await openRoundMenu(user, "午前練習");
      await user.click(await screen.findByTestId("round-delete"));
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // When
      await act(async () => rig.connectivity.goOnline());

      // Then
      expect(await screen.findByText("午後練習")).toBeInTheDocument();
      expect(screen.queryByText("午前練習")).toBeNull();
    });

    it("削除してから離れて戻ると、記憶した表示から削除したラウンドを除く", async () => {
      // Given
      fetchResolves(completed);
      const user = userEvent.setup();
      const { unmount } = renderHistory();
      await screen.findByText("午前練習");
      await openRoundMenu(user, "午前練習");
      await user.click(await screen.findByTestId("round-delete"));
      await user.click(screen.getByTestId("confirm-dialog-confirm"));
      await waitFor(() => expect(screen.queryByText("午前練習")).toBeNull());
      unmount();

      // When
      renderHistory();

      // Then
      expect(screen.getByText("午後練習")).toBeInTheDocument();
      expect(screen.queryByText("午前練習")).toBeNull();
      expect(loadList()).toHaveBeenCalledTimes(1);
    });
  });

  describe("カードからラウンドを抜ける", () => {
    const shared = completed.map((round) => ({ ...round, deletable: false }));

    async function openLeaveConfirm() {
      fetchResolves(shared);
      const user = userEvent.setup();
      renderHistory();
      await screen.findByText("午前練習");
      await openRoundMenu(user, "午前練習");
      await user.click(await screen.findByTestId("round-leave"));
      return user;
    }

    it("抜けられると、確認を閉じ、先頭のページから取り直す", async () => {
      // Given
      const user = await openLeaveConfirm();

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      await waitFor(() => expect(loadList()).toHaveBeenCalledTimes(2));
      expect(loadList().mock.calls[1]).toEqual(loadList().mock.calls[0]);
      expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
    });

    it("抜けるのに失敗すると、失敗を確認に示し、取り直さない", async () => {
      // Given
      rig.roundsDatabase.rpc.mockResolvedValue({
        data: null,
        error: { message: "x" },
        status: 500,
      });
      const user = await openLeaveConfirm();

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      expect(
        await screen.findByText(roundsText("membersFailure.leaveFailed")),
      ).toBeInTheDocument();
      expect(loadList()).toHaveBeenCalledTimes(1);
    });
  });

  describe("「チーム」「ユーザー」の絞り込み", () => {
    const SelfId = "b2000000-0000-0000-0000-000000000001";
    const UedaId = "b2000000-0000-0000-0000-000000000002";
    const team = {
      id: "team-1",
      name: "朝練",
      members: [
        { id: SelfId, name: "わたなべ" },
        { id: UedaId, name: "うえだ" },
      ],
    };
    const people = { selfId: SelfId, teams: [team] };

    const teamField = () => screen.getByTestId("history-filter-team");
    const userField = () => screen.getByTestId("history-filter-owners");
    // 開いた「ユーザー」欄の、指定した名前のチェック。
    const owner = (name: string) =>
      within(screen.getByRole("dialog")).getByRole("checkbox", { name });
    // ページの取得に渡した、チームと選んだ利用者。
    const requested = () =>
      loadList().mock.calls.map(([condition]) => [
        condition.teamId,
        condition.ownerIds,
      ]);

    async function chooseTeam(
      user: ReturnType<typeof userEvent.setup>,
      name: string,
    ) {
      await user.click(teamField());
      await user.click(await screen.findByRole("option", { name }));
    }

    // 選択肢のある一覧を表示してから、パネルを開く。
    async function openWithPeople() {
      loadPeople().mockResolvedValue({ status: "ok", data: people });
      return renderOpenedHistory();
    }

    it("チームを選ぶと全員を選んだ状態になり、チェックを外して検索すると、その条件で取得し、記憶へ書く", async () => {
      // Given
      const user = await openWithPeople();
      await chooseTeam(user, team.name);
      const allLabel = userField().textContent;
      await user.click(userField());
      await user.click(owner("わたなべ"));
      await user.keyboard("{Escape}");

      // When
      await applyFilter();

      // Then
      expect(allLabel).toBe(roundsText("historyFilterOwnersAll"));
      expect(requested()).toEqual([
        [null, []],
        [team.id, [UedaId]],
      ]);
      expect(memory.stored()).toMatchObject({
        teamId: team.id,
        ownerIds: [UedaId],
      });
    });

    it("利用者を0人にして検索すると、エラーを表示し、取得し直さない", async () => {
      // Given
      const user = await openWithPeople();
      await chooseTeam(user, team.name);
      await user.click(userField());
      await user.click(owner(roundsText("historyFilterOwnersAll")));
      await user.keyboard("{Escape}");

      // When
      await applyFilter();

      // Then
      expect(
        screen.getByText(roundsText("historyFilterOwnersError")),
      ).toBeInTheDocument();
      expect(requested()).toEqual([[null, []]]);
    });
  });
});
