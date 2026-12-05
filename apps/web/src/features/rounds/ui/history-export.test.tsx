import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionReading } from "@/features/auth/application/session";
import { createFakeSessionReader } from "@/features/auth/application/session-reader-test-helpers";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import { installFakeViewport } from "@/lib/viewport/fake-viewport-test-helpers";
import { createContentFetcher } from "../application/content-fetcher";
import { createFakeHistoryViewMemory } from "../application/fake-history-view-memory-test-helpers";
import { createRoundExport } from "../application/round-export";
import {
  createRoundFetching,
  type RoundQueries,
} from "../application/round-fetching";
import type { FetchResult } from "../domain/fetch-status";
import {
  DEFAULT_HISTORY_INPUT,
  DEFAULT_HISTORY_VIEW_STATE,
  type HistoryCondition,
  type HistoryUnit,
} from "../domain/history-view-state";
import type { QueryOutcome } from "../domain/query-outcome";
import type { RoundExportItem, RoundExportPage } from "../domain/round-export";
import {
  bytesOf,
  CSV_COLUMN_NAMES,
  csvColumn,
  csvColumns,
  parseCsv,
  textOf,
} from "../domain/round-export-csv-test-helpers";
import {
  exportDistance,
  exportEnd,
  exportItem,
  fieldExportDistance,
} from "../domain/round-export-test-helpers";
import type { LoadedRoundsList } from "../domain/round-list";
import {
  seedTargetFace,
  seedTargetFaces,
} from "../domain/target-face-test-helpers";
import { installDownloadCapture } from "./download-test-helpers";
import { installFakeIntersectionObserver } from "./intersection-observer-test-helpers";
import {
  fakeSearchParams,
  followReplaceState,
} from "./navigation-test-helpers";
import {
  createFakeRoundProcedures,
  createFakeRoundsListStore,
  createFakeRoundWindow,
  distanceListItem,
  roundListItem,
  stubCardLayout,
} from "./round-stores-test-helpers";
import {
  RoundProceduresProvider,
  RoundsListStoreProvider,
  RoundWindowProvider,
} from "./rounds-context";
import { RoundsHistory } from "./rounds-history";

const suspense = vi.hoisted(() => ({ pending: null as Promise<void> | null }));

vi.mock("next/navigation", async () => {
  const { fakeSearchParams: fake } = await import("./navigation-test-helpers");
  return {
    useSearchParams: () => {
      if (suspense.pending) throw suspense.pending;
      return fake.useSearchParams();
    },
  };
});

const roundsText = translatorFor("rounds");

// 屋外の完了ラウンドの出力の項目。70mの1距離に、10点と9点の矢がある。
function outdoorItem(roundId: string, name: string): RoundExportItem {
  return exportItem(roundId, {
    name,
    distances: [exportDistance(1, { shots: exportEnd(1, ["10", "9"]) })],
  });
}

const MORNING = outdoorItem("round-1", "午前練習");
const EVENING = outdoorItem("round-2", "午後練習");

// 画面の一覧。単位に応じて、2件を返す。
function listPage(
  unit: HistoryUnit,
  overrides: Partial<LoadedRoundsList> = {},
): FetchResult<LoadedRoundsList> {
  const items = [MORNING, EVENING].map((item) =>
    unit === "distance"
      ? distanceListItem({
          id: `d-${item.roundId}`,
          roundId: item.roundId,
          name: item.name,
        })
      : roundListItem({ id: item.roundId, name: item.name }),
  );
  return {
    status: "ok",
    data: {
      items,
      hasMore: false,
      after: items.at(-1)?.id ?? null,
      deleted: new Set(),
      ...overrides,
    },
  };
}

type ExportRequest = Parameters<RoundQueries["exportPage"]>[0];

// 画面の一覧(`screenList`)と、出力の問い合わせ、的、認証、時計、接続を偽物にする。取得と出力の手続きは実物である。
let screenList: ReturnType<typeof createFakeRoundsListStore>;
let fakeWindow: ReturnType<typeof createFakeRoundWindow>;
let fakeProcedures: ReturnType<typeof createFakeRoundProcedures>;
// 画面へ渡す手続きの入れ物。出力の手続きだけを実物にする。
let procedures: ComponentProps<typeof RoundProceduresProvider>["procedures"];
let exportPage: ReturnType<typeof vi.fn<RoundQueries["exportPage"]>>;
let targetFaces: ReturnType<typeof vi.fn<RoundQueries["targetFaces"]>>;
let exportItems: RoundExportItem[];
let auth: { read: () => Promise<SessionReading> };
let clock: ReturnType<typeof createManualClock>;
let connectivity: ReturnType<typeof createFakeConnectivity>;
let downloads: ReturnType<typeof installDownloadCapture>;
let viewport: ReturnType<typeof installFakeViewport>;

// 出力の対象の全件を、指定された件数とIDに応じて返す。項目のIDはラウンドのID(距離単位でも同じ印を使う)。
function respond({ ids, size }: ExportRequest): QueryOutcome<RoundExportPage> {
  const all = exportItems.map((item) => item.roundId);
  const items = (ids ?? all.slice(0, size)).flatMap(
    (id) => exportItems.find((item) => item.roundId === id) ?? [],
  );
  return { status: "ok", data: { ids: ids === null ? all : [], items } };
}

// 件数の境界を超える対象。区切りと進捗が検証の対象である。
function manyItems(count: number): RoundExportItem[] {
  return Array.from({ length: count }, (_, index) =>
    outdoorItem(`many-${index}`, `記録${index}`),
  );
}

function installExport() {
  auth = {
    read: async () => ({ status: "authenticated", userId: "user-1" }),
  };
  const { sessionReader } = createFakeSessionReader([() => auth.read()]);
  const queries: RoundQueries = {
    exportPage,
    targetFaces,
    roundDetail: vi.fn(),
    roundDetails: vi.fn(),
    roundsList: vi.fn(),
    presets: vi.fn(),
    syncGeneration: vi.fn(),
    historyPeople: vi.fn(),
  };
  const fetching = createRoundFetching({
    content: createContentFetcher({ sessionReader, connectivity, clock }),
    queries,
    snapshots: { load: () => null, save: vi.fn(), update: vi.fn() },
    clock,
  });
  procedures = {
    ...fakeProcedures,
    roundExport: createRoundExport({ fetching }),
  };
}

beforeEach(() => {
  viewport = installFakeViewport();
  screenList = createFakeRoundsListStore();
  screenList.store.loadList.mockImplementation(
    async (condition: HistoryCondition) => listPage(condition.unit),
  );
  exportItems = [MORNING, EVENING];
  exportPage = vi.fn<RoundQueries["exportPage"]>(async (request) =>
    respond(request),
  );
  targetFaces = vi.fn<RoundQueries["targetFaces"]>(async () => ({
    status: "ok",
    data: seedTargetFaces(),
  }));
  clock = createManualClock();
  connectivity = createFakeConnectivity();
  fakeProcedures = createFakeRoundProcedures();
  fakeProcedures.historyViewMemory = createFakeHistoryViewMemory(
    DEFAULT_HISTORY_VIEW_STATE,
  ).memory;
  installExport();
  fakeWindow = createFakeRoundWindow();
  fakeWindow.setLocal({ inProgress: [] });
  followReplaceState();
  installFakeIntersectionObserver();
  downloads = installDownloadCapture();
});

afterEach(() => {
  cleanup();
  downloads.restore();
  viewport.restore();
  suspense.pending = null;
  fakeSearchParams.reset();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function renderHistory() {
  // jsdomは幅を測れないため、全ての要素が入る寸法をスタブで与える。
  stubCardLayout();
  return render(
    <RoundWindowProvider roundWindow={fakeWindow.roundWindow}>
      <RoundsListStoreProvider store={screenList.store}>
        <RoundProceduresProvider procedures={procedures}>
          <RoundsHistory />
        </RoundProceduresProvider>
      </RoundsListStoreProvider>
    </RoundWindowProvider>,
    { wrapper: IntlTestProvider },
  );
}

type User = ReturnType<typeof userEvent.setup>;

// 一覧を表示して、利用者の操作を始められるようにする。
async function openHistory() {
  const user = userEvent.setup();
  const view = renderHistory();
  await screen.findByText("午後練習");
  return { user, ...view };
}

function trigger() {
  return screen.getByRole("button", { name: roundsText("exportAction") });
}

async function openDialog(user: User) {
  await user.click(trigger());
  return screen.findByRole("dialog", { name: roundsText("exportAction") });
}

// 出力のパネル。名前付きのポップアップとして`dialog`の役割を持つ。
function dialog() {
  return screen.getByRole("dialog", { name: roundsText("exportAction") });
}

function queryDialog() {
  return screen.queryByRole("dialog", { name: roundsText("exportAction") });
}

// パネルのボタンは出力ボタンだけで、名前は処理中に進捗になる。
function runButton() {
  return within(dialog()).getByRole("button");
}

// 指定の名前の出力ボタンの`aria-disabled`。その名前のボタンが無ければnull。
function disabledOfButton(name: string) {
  const button = within(dialog()).queryByRole("button", { name });
  return button?.getAttribute("aria-disabled") ?? null;
}

// 出力を押す。押すとパネルは閉じる。
async function pressRun(user: User) {
  await user.click(runButton());
}

// 一覧を表示してパネルを開く。
async function openExport() {
  const view = await openHistory();
  await openDialog(view.user);
  return view;
}

async function closeDialog(user: User) {
  await user.keyboard("{Escape}");
  await waitFor(() => expect(queryDialog()).toBeNull());
}

const statusText = () => within(dialog()).getByRole("status").textContent;

// 結果か理由が出るまで待つ。失敗と0件はパネルが自動で開く。
async function waitForStatus(message: string) {
  await waitFor(() => expect(statusText()).toBe(message));
}

// 終了後の表示。結果か理由の文言は状態の領域だけにあり、進捗はどこにも無く、ボタンは押せる「CSVで出力」である。
function expectFinished(message: string) {
  expect(statusText()).toBe(message);
  expect(document.body.textContent?.split(message)).toHaveLength(2);
  expect(document.body.textContent).not.toContain("%");
  expect(trigger()).not.toHaveAttribute("aria-describedby");
  expect(disabledOfButton(roundsText("exportRun"))).toBe("false");
}

// 出力の次の問い合わせを保留にする。
function holdExport() {
  const pending = Promise.withResolvers<QueryOutcome<RoundExportPage>>();
  exportPage.mockImplementationOnce(() => pending.promise);
  return pending;
}

// 保留を解き、出力の続きが進むのを待つ。
async function release(
  pending: ReturnType<typeof holdExport>,
  outcome: QueryOutcome<RoundExportPage>,
) {
  await act(async () => {
    pending.resolve(outcome);
    await clock.advanceAsync(0);
  });
}

const answer = async (request: ExportRequest) => respond(request);

// 既定の対象(2件)の初回の応答。
const firstPage = () =>
  respond({ userId: "user-1", condition: CONDITION, ids: null, size: 500 });
const CONDITION: HistoryCondition = DEFAULT_HISTORY_VIEW_STATE.input;

const savedText = (index = 0) => textOf(downloads.saved[index].blob);

async function deleteFromCard(user: User, roundName: string) {
  const item = screen.getByText(roundName).closest("li");
  if (!item) throw new Error(`round item not found: ${roundName}`);
  await user.click(within(item).getByTestId("round-menu-trigger"));
  await user.click(await screen.findByTestId("round-delete"));
  await user.click(screen.getByTestId("confirm-dialog-confirm"));
  await waitFor(() => expect(screen.queryByText(roundName)).toBeNull());
}

// 屋外に絞った条件を記憶から読み、条件のタグを1つ持つ一覧にする。
function rememberOutdoorCondition() {
  fakeProcedures.historyViewMemory = createFakeHistoryViewMemory({
    input: { ...DEFAULT_HISTORY_INPUT, format: "outdoor" },
  }).memory;
  installExport();
}

// 屋外の条件のタグの「×」を押して、条件を外す。
async function removeOutdoorTag(user: User) {
  await user.click(
    screen.getByRole("button", {
      name: roundsText("historyTagRemove", {
        tag: roundsText("formatOption.outdoor"),
      }),
    }),
  );
  await act(async () => {});
}

// 一覧が最後に取得した条件の種別。条件を外したことが一覧へ届いたかを見る。
function lastListedFormat() {
  return screenList.store.loadList.mock.lastCall?.[0].format;
}

describe("点数一覧のCSV出力", () => {
  describe("操作とパネル", () => {
    it("条件を読み終えると、名前が「CSV出力」のボタンを出し、読み込み前の枠には出さない", async () => {
      // Given
      const loading = Promise.withResolvers<void>();
      suspense.pending = loading.promise;
      renderHistory();
      const name = roundsText("exportAction");
      const before = screen.queryByRole("button", { name });

      // When
      await act(async () => {
        suspense.pending = null;
        loading.resolve();
      });

      // Then
      expect(before).toBeNull();
      expect(await screen.findByRole("button", { name })).toBeInTheDocument();
    });

    it("開くと、説明と「CSVで出力」のボタンと、空の状態の領域だけを示し、停止の注意は示さない(文言)", async () => {
      // Given
      const { user } = await openHistory();

      // When
      await user.click(trigger());

      // Then
      const opened = await screen.findByRole("dialog", { name: "CSV出力" });
      expect(opened.textContent).toBe(
        "CSV出力該当する記録をダウンロードします。CSVで出力",
      );
      expect(within(opened).getByRole("status")).toBeEmptyDOMElement();
    });

    it("出力を押すと、パネルを閉じ、トリガーは名前「CSV出力」のまま、説明に「出力（0%）」を持つ(文言)", async () => {
      // Given
      holdExport();
      const { user } = await openExport();

      // When
      await pressRun(user);

      // Then
      await waitFor(() => expect(queryDialog()).toBeNull());
      expect(trigger()).toHaveAccessibleName("CSV出力");
      expect(trigger()).toHaveAccessibleDescription("出力（0%）");
      expect(downloads.saved).toEqual([]);
    });

    it("出力中に開き直すと、ボタンは押せない進捗の表示で、押しても取得と保存は増えない", async () => {
      // Given
      const pending = holdExport();
      const { user } = await openExport();
      await pressRun(user);
      await openDialog(user);

      // When
      await pressRun(user);
      const during = [
        disabledOfButton(roundsText("exportProgress", { percent: "0" })),
        statusText(),
      ];
      await release(pending, firstPage());

      // Then
      expect(during).toEqual(["true", ""]);
      expect(exportPage).toHaveBeenCalledTimes(1);
      expect(downloads.saved).toHaveLength(1);
    });

    it("出力中にパネルを開いて閉じても、出力を続けて1回保存する", async () => {
      // Given
      const pending = holdExport();
      const { user } = await openExport();
      await pressRun(user);
      await openDialog(user);

      // When
      await closeDialog(user);
      await release(pending, firstPage());

      // Then
      await waitFor(() => expect(downloads.saved).toHaveLength(1));
      expect(exportPage).toHaveBeenCalledTimes(1);
      expect(csvColumn(await savedText(), "name")).toEqual([
        "午前練習",
        "午前練習",
        "午後練習",
        "午後練習",
      ]);
    });
  });

  describe("進捗と結果", () => {
    it("進捗はトリガーの説明の割合だけで進み、パネルは閉じたまま、保存はまだしない", async () => {
      // Given
      exportItems = manyItems(1201);
      const holds = [
        Promise.withResolvers<void>(),
        Promise.withResolvers<void>(),
      ];
      exportPage.mockImplementationOnce(answer);
      for (const hold of holds) {
        exportPage.mockImplementationOnce(async (request) => {
          await hold.promise;
          return respond(request);
        });
      }
      const { user } = await openExport();
      const seen: string[] = [];
      const saved: number[] = [];
      const opened: boolean[] = [];

      // When
      await pressRun(user);
      for (const hold of holds) {
        await act(() => clock.advanceAsync(0));
        seen.push(
          document.getElementById(
            trigger().getAttribute("aria-describedby") ?? "",
          )?.textContent ?? "",
        );
        saved.push(downloads.saved.length);
        opened.push(queryDialog() !== null);
        await act(async () => {
          hold.resolve();
          await clock.advanceAsync(0);
        });
      }

      // Then
      expect(saved).toEqual([0, 0]);
      expect(opened).toEqual([false, false]);
      const [first, second] = seen.map((text) => {
        const percent = Number(text.match(/\d+/)?.[0]);
        expect(text).toBe(
          roundsText("exportProgress", { percent: String(percent) }),
        );
        return percent;
      });
      expect(first).toBeGreaterThan(0);
      expect(second).toBeGreaterThan(first);
      expect(second).toBeLessThan(100);
      await waitFor(() => expect(downloads.saved).toHaveLength(1));
    });

    it("閉じたまま完了すると、パネルを開かず、保存を渡した時点の端末の日時の名前で22列のCSVを1回保存する", async () => {
      // Given
      const vertical = seedTargetFace("A13");
      const field = exportItem("round-field", {
        name: "フィールド練習",
        format: "field",
        bowType: "barebow",
        distances: [
          fieldExportDistance(1, { shots: exportEnd(1, ["6"]) }),
          fieldExportDistance(2, {
            distance: null,
            isMarked: false,
            targetFaceId: vertical.id,
            shots: exportEnd(1, ["5"]),
          }),
        ],
      });
      exportItems = [MORNING, field];
      // UTCでも日本時間でもない時間帯にして、端末のローカル時刻を固定する。時計だけを偽物にする。
      vi.stubEnv("TZ", "Asia/Kolkata");
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 50));
      // 保存の前の最後の取得(的)を保留して、その間に時刻を進める。
      const faces =
        Promise.withResolvers<
          Awaited<ReturnType<RoundQueries["targetFaces"]>>
        >();
      targetFaces.mockImplementationOnce(() => faces.promise);
      const { user } = await openExport();

      // When
      await pressRun(user);
      await waitFor(() => expect(targetFaces).toHaveBeenCalled());
      await act(async () => {
        vi.setSystemTime(new Date(2027, 0, 2, 0, 4, 5));
        faces.resolve({ status: "ok", data: seedTargetFaces() });
        await clock.advanceAsync(0);
      });

      // Then
      await waitFor(() => expect(downloads.saved).toHaveLength(1));
      expect(queryDialog()).toBeNull();
      expect(trigger()).not.toHaveAttribute("aria-describedby");
      const [saved] = downloads.saved;
      expect(saved.name).toBe("aims_scores_20270102_000405.csv");
      expect(saved.blob.type).toBe("text/csv;charset=utf-8");
      expect([...(await bytesOf(saved.blob)).slice(0, 3)]).toEqual([
        0xef, 0xbb, 0xbf,
      ]);
      const csv = await savedText();
      expect(parseCsv(csv)[0]).toEqual(CSV_COLUMN_NAMES);
      const outdoor = ["outdoor", "recurve", "true", "single"];
      expect(
        csvColumns(csv, "format", "bow_type", "is_marked", "placement"),
      ).toEqual([
        outdoor,
        outdoor,
        ["field", "barebow", "true", "single"],
        ["field", "barebow", "false", "vertical"],
      ]);
    });

    it("閉じている間に完了した出力は、次に開いたパネルに完了を示す(文言)", async () => {
      // Given
      const { user } = await openExport();
      await pressRun(user);
      await waitFor(() => expect(downloads.saved).toHaveLength(1));

      // When
      await openDialog(user);

      // Then
      expectFinished("出力が完了しました。");
      expect(downloads.saved).toHaveLength(1);
    });

    it.each<[string, HistoryUnit]>([
      ["ラウンド単位", "round"],
      ["距離単位", "distance"],
    ])(
      "%sの対象0件は保存せず、パネルを自動で開いて「該当する記録がありません。」を示し、完了の文言は示さない(文言)",
      async (_, unit) => {
        // Given
        fakeProcedures.historyViewMemory = createFakeHistoryViewMemory({
          input: { ...DEFAULT_HISTORY_INPUT, unit },
        }).memory;
        installExport();
        exportItems = [];
        const { user } = await openExport();

        // When
        await pressRun(user);

        // Then
        await waitForStatus("該当する記録がありません。");
        expectFinished("該当する記録がありません。");
        expect(document.body.textContent).not.toContain("出力が完了しました。");
        expect(downloads.saved).toEqual([]);
      },
    );

    it("出力の後に一覧の別の操作へフォーカスを移していると、0件でパネルを自動で開いても、フォーカスはその操作のまま", async () => {
      // Given
      exportItems = [];
      const pending = holdExport();
      const { user } = await openExport();
      await pressRun(user);
      const filter = screen.getByRole("button", {
        name: roundsText("historyFilterTitle"),
      });
      act(() => filter.focus());

      // When
      await release(pending, firstPage());

      // Then
      await waitForStatus(roundsText("exportEmpty"));
      expect(filter).toHaveFocus();
    });

    it("0件を示したパネルを閉じると結果を破棄し、次に開くと状態の領域は空で、ボタンは押せる「CSVで出力」である", async () => {
      // Given
      exportItems = [];
      const { user } = await openExport();
      await pressRun(user);
      await waitForStatus(roundsText("exportEmpty"));
      await closeDialog(user);

      // When
      await openDialog(user);

      // Then
      expect(within(dialog()).getByRole("status")).toBeEmptyDOMElement();
      expect(disabledOfButton(roundsText("exportRun"))).toBe("false");
    });

    it("保存に使ったURLは、保存へ渡す時点では解放せず、後で解放する", async () => {
      // Given
      const { unmount } = await openExport();
      // 保存の時点で予約されるタイマーを実行できるよう、出力の前に偽物にする。
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      // userEventは偽のタイマーの下で進まないため、押下を直接行う。
      fireEvent.click(runButton());
      await act(() => clock.advanceAsync(0));
      const [saved] = downloads.saved;

      // When
      act(() => {
        vi.runAllTimers();
      });
      unmount();

      // Then
      expect(saved.revokedAtSave).toBe(false);
      expect(downloads.isRevoked(saved.url)).toBe(true);
    });
  });

  describe("開始時の条件", () => {
    it("屋外に絞って出力を始めた後に条件のタグで絞り込みを外しても、続きは開始時の条件で取得し、1回保存する", async () => {
      // Given
      rememberOutdoorCondition();
      exportItems = manyItems(501);
      exportPage.mockImplementationOnce(answer);
      const pending = holdExport();
      const { user } = await openExport();
      await pressRun(user);
      await waitFor(() => expect(exportPage).toHaveBeenCalledTimes(2));
      const request = exportPage.mock.calls[1][0];

      // When
      await removeOutdoorTag(user);
      await release(pending, respond(request));

      // Then
      await waitFor(() => expect(downloads.saved).toHaveLength(1));
      expect(lastListedFormat()).toBeNull();
      expect(
        exportPage.mock.calls.map(([{ condition }]) => condition.format),
      ).toEqual(["outdoor", "outdoor"]);
      expect(csvColumn(await savedText(), "name")).toHaveLength(501 * 2);
    });

    // 自動で開いた0件・失敗のパネルの外でタグを押すと、閉じる操作として結果を破棄する。条件の変更だけによる破棄が無いことは、閉じたまま終わる完了で確かめる。
    it("屋外に絞った出力が閉じたまま完了した後に条件のタグで絞り込みを外しても、次に開いたパネルに完了を示す", async () => {
      // Given
      rememberOutdoorCondition();
      const { user } = await openExport();
      await pressRun(user);
      await waitFor(() => expect(downloads.saved).toHaveLength(1));
      await removeOutdoorTag(user);
      await waitFor(() => expect(lastListedFormat()).toBeNull());

      // When
      await openDialog(user);

      // Then
      expect(statusText()).toBe(roundsText("exportComplete"));
      expect(downloads.saved).toHaveLength(1);
    });
  });

  describe("失敗", () => {
    it.each<[string, () => Promise<QueryOutcome<RoundExportPage>>, string]>([
      [
        "オフライン",
        async () => {
          connectivity.goOffline();
          return { status: "comm-failure" };
        },
        "ネットワークに接続されていません",
      ],
      [
        "サインインが必要",
        async () => {
          auth.read = async () => ({ status: "unauthenticated" });
          return { status: "auth-rejected" };
        },
        "サインインが必要です。",
      ],
      [
        "取得の失敗",
        async () => ({ status: "failed" }),
        "出力に失敗しました。",
      ],
    ])(
      "続きの取得が%sなら、保存せず、パネルを自動で開いて理由を示す(文言)",
      async (_, fail, message) => {
        // Given
        exportItems = manyItems(501);
        exportPage.mockImplementationOnce(answer).mockImplementationOnce(fail);
        const { user } = await openExport();

        // When
        await pressRun(user);

        // Then
        await waitForStatus(message);
        expectFinished(message);
        expect(exportPage).toHaveBeenCalledTimes(2);
        expect(downloads.saved).toEqual([]);
      },
    );

    it("点数一覧の先頭のページの取得中の出力は失敗にして保存せず、パネルを自動で開いて示す", async () => {
      // Given
      screenList.store.loadList.mockReturnValue(new Promise(() => {}));
      const user = userEvent.setup();
      renderHistory();
      await openDialog(user);

      // When
      await pressRun(user);

      // Then
      await waitForStatus(roundsText("exportFailed"));
      expect(downloads.saved).toEqual([]);
    });
  });

  describe("対象", () => {
    it.each<[string, () => void, (user: User) => Promise<void>]>([
      [
        "端末の入力中",
        () =>
          fakeWindow.setLocal({
            inProgress: [roundListItem({ id: MORNING.roundId })],
          }),
        async () => {},
      ],
      [
        "この画面で削除した",
        () => {},
        (user) => deleteFromCard(user, "午前練習"),
      ],
      [
        "一覧の削除済みIDの",
        () => {
          screenList.store.loadList.mockResolvedValue(
            listPage("round", { deleted: new Set([MORNING.roundId]) }),
          );
        },
        async () => {},
      ],
    ])("%sラウンドは、保存内容に含めない", async (_, arrange, operate) => {
      // Given
      arrange();
      const { user } = await openHistory();
      await operate(user);
      await openDialog(user);

      // When
      await pressRun(user);

      // Then
      await waitFor(() => expect(downloads.saved).toHaveLength(1));
      expect(csvColumn(await savedText(), "name")).toEqual([
        "午後練習",
        "午後練習",
      ]);
    });
  });

  describe("画面を離れる", () => {
    it("出力中に画面を離れると、保存せず次の取得をしない", async () => {
      // Given
      exportItems = manyItems(501);
      const pending = holdExport();
      const { user, unmount } = await openExport();
      await pressRun(user);
      const request = exportPage.mock.calls[0][0];

      // When
      unmount();
      await release(pending, respond(request));

      // Then
      expect(exportPage).toHaveBeenCalledTimes(1);
      expect(downloads.saved).toEqual([]);
    });
  });
});
