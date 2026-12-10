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
import {
  distanceListItem,
  roundListItem,
} from "@/rounds/parts/card-items-test-helpers";
import {
  seedTargetFace,
  seedTargetFaces,
} from "@/rounds/rules/target-face-test-helpers";
import type { DbResponse } from "@/server";
import { installFakeViewport } from "@/shell/fake-viewport-test-helpers";
import type { RoundExportItem } from "./csv";
import {
  exportDistance,
  exportEnd,
  exportItem,
  fieldExportDistance,
} from "./csv-item-test-helpers";
import {
  bytesOf,
  CSV_COLUMN_NAMES,
  csvColumn,
  csvColumns,
  parseCsv,
  textOf,
} from "./csv-test-helpers";
import {
  installFakeIntersectionObserver,
  setupScreen,
} from "./history-screen-test-helpers";
import { exportResponder } from "./history-test-helpers";
import { DEFAULT_HISTORY_INPUT, type HistoryInput } from "./input";
import type { HistoryPage } from "./list";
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

// 出力の項目と、そのラウンドのID。
type Entry = { id: string; item: RoundExportItem };

// 屋外の完了ラウンドの出力の項目。70mの1距離に、10点と9点の矢がある。
function outdoorEntry(id: string, name: string): Entry {
  return {
    id,
    item: exportItem({
      name,
      distances: [exportDistance(1, { shots: exportEnd(1, ["10", "9"]) })],
    }),
  };
}

const MORNING = outdoorEntry("round-1", "午前練習");
const EVENING = outdoorEntry("round-2", "午後練習");

// 画面の一覧。単位に応じて、2件を返す。
function listPage(input: HistoryInput): HistoryPage {
  const items = [MORNING, EVENING].map(({ id, item }) =>
    input.unit === "distance"
      ? distanceListItem({ id: `d-${id}`, roundId: id, name: item.name })
      : roundListItem({ id, name: item.name }),
  );
  return { items, after: null };
}

// 件数の境界を超える対象。区切りが検証の対象である。
function manyEntries(count: number): Entry[] {
  return Array.from({ length: count }, (_, index) =>
    outdoorEntry(`many-${index}`, `記録${index}`),
  );
}

type Rpc = (name: string, args: Record<string, unknown>) => Promise<DbResponse>;

// 出力の対象と、出力の関数の呼び出し。`next`を置くと、次の呼び出しはそれで応える。
let exportEntries: Entry[];
let overrides: Rpc[];
const exportRpc = vi.fn<Rpc>(async (name, args) => {
  const override = overrides.shift();
  if (override) return override(name, args);
  return exportResponder(exportEntries)(args);
});

let rig: Awaited<ReturnType<typeof setupScreen>>;
let downloads: ReturnType<typeof installDownloadCapture>;
let viewport: ReturnType<typeof installFakeViewport>;

// ファイルの保存(ダウンロード)を捕まえる。jsdomには保存もオブジェクトURLも無いため、ダウンロードに渡すBlobとファイル名を記録する。
function installDownloadCapture() {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const blobs = new Map<string, Blob>();
  const saved: {
    blob: Blob;
    name: string;
    url: string;
    revokedAtSave: boolean;
  }[] = [];
  const revoked = new Set<string>();
  URL.createObjectURL = ((blob: Blob) => {
    const url = `blob:test/${blobs.size + 1}`;
    blobs.set(url, blob);
    return url;
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = (url) => {
    revoked.add(url);
  };
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      const url = this.getAttribute("href") ?? "";
      const blob = blobs.get(url);
      if (blob && this.hasAttribute("download")) {
        saved.push({
          blob,
          name: this.download,
          url,
          revokedAtSave: revoked.has(url),
        });
      }
    });
  return {
    saved,
    isRevoked: (url: string) => revoked.has(url),
    restore() {
      click.mockRestore();
      URL.createObjectURL = originalCreate;
      // 解放を遅らせる時計が後始末の後に動いても失敗しないよう、元が無ければ何もしない関数を残す。
      URL.revokeObjectURL = originalRevoke ?? (() => {});
    },
  };
}

async function setup(options: Parameters<typeof setupScreen>[0] = {}) {
  cleanup();
  rig = await setupScreen({
    faces: seedTargetFaces(),
    rpc: exportRpc,
    ...options,
  });
  rig.loadPage.mockImplementation(async (input) => ({
    status: "ok",
    data: listPage(input),
  }));
}

beforeEach(async () => {
  sessionStorage.clear();
  localStorage.clear();
  viewport = installFakeViewport();
  exportEntries = [MORNING, EVENING];
  overrides = [];
  exportRpc.mockClear();
  await setup();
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
  vi.unstubAllGlobals();
});

type User = ReturnType<typeof userEvent.setup>;

// 一覧を表示して、利用者の操作を始められるようにする。
async function openHistory() {
  const user = userEvent.setup();
  const view = rig.renderScreen();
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

// パネルのボタンは出力ボタンだけである。
function runButton() {
  return within(dialog()).getByRole("button");
}

// 指定の名前の出力ボタンが無効か。その名前のボタンが無ければnull。
function disabledOfButton(name: string) {
  const button = within(dialog()).queryByRole("button", { name });
  return button ? button.hasAttribute("disabled") : null;
}

async function pressRun(user: User) {
  await user.click(runButton());
}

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

const spinner = () => screen.queryByTestId("export-spinner");

// 終了後の表示。結果か理由の文言は状態の領域だけにあり、スピナーは無く、ボタンは押せる「CSVで出力」である。
function expectFinished(message: string) {
  expect(statusText()).toBe(message);
  expect(document.body.textContent?.split(message)).toHaveLength(2);
  expect(spinner()).toBeNull();
  expect(disabledOfButton(roundsText("exportRun"))).toBe(false);
}

// 出力の次の呼び出しを保留にする。解くと、そのときの対象で応える。
function holdExport() {
  const pending = Promise.withResolvers<void>();
  overrides.push(async (_name, args) => {
    await pending.promise;
    return exportResponder(exportEntries)(args);
  });
  return pending;
}

async function release(pending: ReturnType<typeof holdExport>) {
  await act(async () => {
    pending.resolve();
    await rig.clock.advanceAsync(0);
  });
}

const savedText = (index = 0) => textOf(downloads.saved[index].blob);
const exportCalls = () =>
  exportRpc.mock.calls.filter(([name]) => name === "rounds_export");

describe("点数一覧のCSV出力", () => {
  describe("操作とパネル", () => {
    it("条件を読み終えると、名前が「CSV出力」のボタンを出し、読み込み前の枠には出さない", async () => {
      // Given
      const loading = Promise.withResolvers<void>();
      suspense.pending = loading.promise;
      rig.renderScreen();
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

    it("開くと、説明と「CSVで出力」のボタンと、空の状態の領域だけを示す(文言)", async () => {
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

    it("出力を押すと、パネルを閉じ、トリガーは名前「CSV出力」のままスピナーを出す(文言)", async () => {
      // Given
      holdExport();
      const { user } = await openExport();

      // When
      await pressRun(user);

      // Then
      await waitFor(() => expect(queryDialog()).toBeNull());
      expect(trigger()).toHaveAccessibleName("CSV出力");
      expect(spinner()).toBeInTheDocument();
      expect(downloads.saved).toEqual([]);
    });

    it("出力中に開き直すと、ボタンは押せず、押しても取得と保存は増えない", async () => {
      // Given
      const pending = holdExport();
      const { user } = await openExport();
      await pressRun(user);
      await openDialog(user);

      // When
      await pressRun(user);
      const during = [disabledOfButton(roundsText("exportRun")), statusText()];
      await release(pending);

      // Then
      await waitFor(() => expect(downloads.saved).toHaveLength(1));
      expect(during).toEqual([true, ""]);
      expect(exportCalls()).toHaveLength(1);
    });

    it("出力中にパネルを開いて閉じても、出力を続けて1回保存する", async () => {
      // Given
      const pending = holdExport();
      const { user } = await openExport();
      await pressRun(user);
      await openDialog(user);

      // When
      await closeDialog(user);
      await release(pending);

      // Then
      await waitFor(() => expect(downloads.saved).toHaveLength(1));
      expect(exportCalls()).toHaveLength(1);
      expect(csvColumn(await savedText(), "name")).toEqual([
        "午前練習",
        "午前練習",
        "午後練習",
        "午後練習",
      ]);
    });
  });

  describe("進捗と結果", () => {
    it("閉じたまま完了すると、パネルを開かず、保存を渡した時点の端末の日時の名前で22列のCSVを1回保存する(R-D16)", async () => {
      // Given
      const vertical = seedTargetFace("A13");
      const field = exportItem({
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
      exportEntries = [MORNING, { id: "round-field", item: field }];
      // UTCでも日本時間でもない時差(+5:30)の端末で、年をまたぐ直前から始める。
      await setup({
        now: Date.UTC(2026, 11, 31, 18, 29, 50),
        utcOffsetMinutes: 330,
      });
      const { user } = await openExport();
      // 保存の前の最後の取得(的)を保留して、その間に時刻を進める。
      const faces = Promise.withResolvers<void>();
      const select = rig.roundsDatabase.select.getMockImplementation();
      rig.roundsDatabase.select.mockImplementationOnce(async (query) => {
        await faces.promise;
        return (select as NonNullable<typeof select>)(query);
      });
      const selected = rig.roundsDatabase.select.mock.calls.length;

      // When
      await pressRun(user);
      await waitFor(() =>
        expect(rig.roundsDatabase.select.mock.calls.length).toBe(selected + 1),
      );
      await act(async () => {
        rig.clock.advance(Date.UTC(2027, 0, 1, 18, 34, 5) - rig.clock.now());
        faces.resolve();
        await rig.clock.advanceAsync(0);
      });

      // Then
      await waitFor(() => expect(downloads.saved).toHaveLength(1));
      expect(queryDialog()).toBeNull();
      expect(spinner()).toBeNull();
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

    it("閉じている間に完了した出力の後に開いたパネルは、出力前の状態である", async () => {
      // Given
      const { user } = await openExport();
      await pressRun(user);
      await waitFor(() => expect(downloads.saved).toHaveLength(1));

      // When
      await openDialog(user);

      // Then
      expect(within(dialog()).getByRole("status")).toBeEmptyDOMElement();
      expect(disabledOfButton(roundsText("exportRun"))).toBe(false);
      expect(downloads.saved).toHaveLength(1);
    });

    it("対象0件は保存せず、パネルを自動で開いて「該当する記録がありません。」を示す(文言)", async () => {
      // Given
      exportEntries = [];
      const { user } = await openExport();

      // When
      await pressRun(user);

      // Then
      await waitForStatus("該当する記録がありません。");
      expectFinished("該当する記録がありません。");
      expect(downloads.saved).toEqual([]);
    });

    it("0件を示したパネルを閉じると結果を破棄し、次に開くと状態の領域は空で、ボタンは押せる「CSVで出力」である", async () => {
      // Given
      exportEntries = [];
      const { user } = await openExport();
      await pressRun(user);
      await waitForStatus(roundsText("exportEmpty"));
      await closeDialog(user);

      // When
      await openDialog(user);

      // Then
      expect(within(dialog()).getByRole("status")).toBeEmptyDOMElement();
      expect(disabledOfButton(roundsText("exportRun"))).toBe(false);
    });

    it("保存に使ったURLは、保存へ渡す時点では解放せず、後で解放する", async () => {
      // Given
      const { unmount } = await openExport();
      // 保存の時点で予約されるタイマーを実行できるよう、出力の前に偽物にする。
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      // userEventは偽のタイマーの下で進まないため、押下を直接行う。
      fireEvent.click(runButton());
      await act(() => rig.clock.advanceAsync(0));
      await act(() => rig.clock.advanceAsync(0));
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

  describe("開始時の条件(R-D15、S-33)", () => {
    it("屋外に絞って出力を始めた後に条件のタグで絞り込みを外しても、続きは開始時の条件で取得し、1回保存する", async () => {
      // Given
      rig.history.writeInput({ ...DEFAULT_HISTORY_INPUT, format: "outdoor" });
      exportEntries = manyEntries(501);
      overrides.push(async (_name, args) =>
        exportResponder(exportEntries)(args),
      );
      const pending = holdExport();
      const { user } = await openExport();
      await pressRun(user);
      await waitFor(() => expect(exportCalls()).toHaveLength(2));

      // When
      await user.click(
        screen.getByRole("button", { name: roundsText("historyTagRemove") }),
      );
      await release(pending);

      // Then
      await waitFor(() => expect(downloads.saved).toHaveLength(1));
      expect(rig.loadPage.mock.lastCall?.[0].format).toBeNull();
      expect(exportCalls().map(([, args]) => args.p_format)).toEqual([
        "outdoor",
        "outdoor",
      ]);
      expect(csvColumn(await savedText(), "name")).toHaveLength(501 * 2);
    });
  });

  describe("失敗", () => {
    it.each<[string, Rpc, string]>([
      [
        "オフライン",
        async () => {
          rig.connectivity.goOffline();
          return { data: null, error: { message: "x" }, status: 0 };
        },
        "ネットワークに接続されていません",
      ],
      [
        "取得の失敗",
        async () => ({ data: null, error: { message: "x" }, status: 500 }),
        "出力に失敗しました。",
      ],
    ])(
      "続きの取得が%sなら、保存せず、パネルを自動で開いて理由を示す(文言)",
      async (_, fail, message) => {
        // Given
        exportEntries = manyEntries(501);
        overrides.push(
          async (_name, args) => exportResponder(exportEntries)(args),
          fail,
        );
        const { user } = await openExport();

        // When
        await pressRun(user);

        // Then
        await waitForStatus(message);
        expectFinished(message);
        expect(exportCalls()).toHaveLength(2);
        expect(downloads.saved).toEqual([]);
      },
    );

    it("失敗を示したパネルで出力を押すと、出力をやり直し、保存するとパネルを閉じる", async () => {
      // Given
      overrides.push(async () => ({
        data: null,
        error: { message: "x" },
        status: 500,
      }));
      const { user } = await openExport();
      await pressRun(user);
      await waitForStatus(roundsText("exportFailed"));

      // When
      await pressRun(user);

      // Then
      await waitFor(() => expect(downloads.saved).toHaveLength(1));
      expect(exportCalls()).toHaveLength(2);
      await waitFor(() => expect(queryDialog()).toBeNull());
      expect(csvColumn(await savedText(), "name")).toEqual([
        "午前練習",
        "午前練習",
        "午後練習",
        "午後練習",
      ]);
    });

    it("点数一覧の先頭のページの取得中でも、出力して1回保存する", async () => {
      // Given
      rig.loadPage.mockReturnValue(new Promise(() => {}));
      const user = userEvent.setup();
      rig.renderScreen();
      await openDialog(user);

      // When
      await pressRun(user);

      // Then
      await waitFor(() => expect(downloads.saved).toHaveLength(1));
    });
  });

  describe("画面を離れる(S-33)", () => {
    it("出力中に画面を離れると、保存せず次の取得をしない", async () => {
      // Given
      exportEntries = manyEntries(501);
      const pending = holdExport();
      const { user, unmount } = await openExport();
      await pressRun(user);
      await waitFor(() => expect(exportCalls()).toHaveLength(1));

      // When
      unmount();
      await release(pending);

      // Then
      expect(exportCalls()).toHaveLength(1);
      expect(downloads.saved).toEqual([]);
    });
  });
});
