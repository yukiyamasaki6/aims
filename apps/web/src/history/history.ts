// 履歴の能力の生成。一覧の取得、条件の記憶、戻ったときの表示の記憶、CSVの出力の手続きを、依存とともに閉じ込める。
// 通信の可否、サインインの確認、時間の上限、結果の写し方は、通信が要る操作の手続き(`action`の`fetchContent`)が持つ。
import { type ContentFetcher, type FetchResult, whenOnlineOf } from "@/action";
import type { Rounds } from "@/rounds";
import { ROUNDS_HISTORY_RETURN_PATH } from "@/routes";
import type { IdentityReader } from "@/session";
import type { PageNavigation } from "@/shell";
import type { Clock, Connectivity } from "@/signals";
import {
  type DeviceStorage,
  type ValueShapeHistory,
  versionedValueOf,
} from "@/storage";
import type { People, Teams } from "@/teams";
import { createCsvFile } from "./csv";
import { createHistoryQueries, type HistoryDatabase } from "./history-queries";
import { DEFAULT_HISTORY_INPUT, type HistoryInput } from "./input";
import {
  type HistoryPage,
  type HistoryPageCursor,
  historyPageOf,
} from "./list";

// 入口が渡す依存。
export type HistoryDeps = {
  // 条件の記憶(`sessionStorage`の`aims:history-view`)の取っ手。
  storage: Pick<DeviceStorage, "session">;
  // 端末の識別(条件の記憶の利用者)。
  identity: IdentityReader;
  // 通信が要る取得の手続き。
  content: ContentFetcher;
  // `createDatabase<"history">()`の接続。
  database: HistoryDatabase;
  // 履歴の画面のURLに戻りの印を付ける(ページを読み込み直さずに、今の履歴を置き換える)。
  pageNavigation: Pick<PageNavigation, "replace" | "here">;
  connectivity: Connectivity;
  clock: Clock;
  // 「チーム」「ユーザー」の選択肢の元。
  teams: Pick<Teams, "fetchPeople">;
  // 読める範囲が変わった通知(戻ったときの表示の記憶を捨てる)と、CSVの的の一覧の取得。
  rounds: Pick<Rounds, "onAccessChanged" | "fetchTargetFaces">;
};

// 戻ったときの表示。連結したページ、「チーム」「ユーザー」の選択肢(取得できていなければnull)、スクロールの位置。
export type HistorySnapshot = {
  page: HistoryPage;
  people: People | null;
  scrollTop: number;
};

const VIEW_KEY = "aims:history-view";
// 記憶した条件。利用者のIDは、書いた時点の端末の識別情報(この画面はサインイン中にだけ出る)。
type StoredView = {
  userId: string | null;
  input: HistoryInput;
};
// 版1の値(配布済みの形)が持つ条件の形の番号。この番号の値だけを版1として読む。
const FIRST_VIEW_NUMBER = 2;

// 版1→2の変換。区分・天気・風を、指定なし(null)で足す。ほかの条件は保つ。
function withRoundConditions(previous: {
  userId: string | null;
  input: object;
}) {
  return {
    ...previous,
    input: { ...previous.input, category: null, weather: null, wind: null },
  };
}

// 条件の保存の形の版の規則の表。条件の形を変えたら段を足す。
const VIEW_HISTORY: ValueShapeHistory<StoredView> = {
  floor: 1,
  steps: [
    {
      version: 2,
      rules: { value: { kind: "convert", convert: withRoundConditions } },
    },
  ],
  readFirst(raw) {
    const { version, ...view } = JSON.parse(raw) as StoredView & {
      version: unknown;
    };
    if (version !== FIRST_VIEW_NUMBER)
      throw new Error("条件の形の番号が版1と違う");
    return view;
  },
  writeFirst: (view) =>
    JSON.stringify({ version: FIRST_VIEW_NUMBER, ...(view as StoredView) }),
};

// 出力の1回に受け取るラウンドの件数。
const EXPORT_PAGE_SIZE = 500;
const EXPORT_FAILED = { status: "error" } as const;

// 出力の要求。`isCurrent`が偽になった実行は、次の取得を始めずに終える(その結果は画面が捨てる)。
type ExportRequest = { input: HistoryInput; isCurrent: () => boolean };

export type History = ReturnType<typeof createHistory>;

// 端末の時刻で、`aims_scores_YYYYMMDD_HHmmss.csv`の形の名前にする。
function csvFileNameOf(clock: Clock): string {
  const local = new Date(clock.now() + clock.utcOffsetMinutes() * 60_000);
  const [month, day, hours, minutes, seconds] = [
    local.getUTCMonth() + 1,
    local.getUTCDate(),
    local.getUTCHours(),
    local.getUTCMinutes(),
    local.getUTCSeconds(),
  ].map((value) => String(value).padStart(2, "0"));
  return `aims_scores_${local.getUTCFullYear()}${month}${day}_${hours}${minutes}${seconds}.csv`;
}

export function createHistory(deps: HistoryDeps) {
  const { content, identity, clock, rounds } = deps;
  const queries = createHistoryQueries(deps.database);
  const view = versionedValueOf<StoredView>(
    deps.storage.session(VIEW_KEY),
    VIEW_HISTORY,
  );
  // 戻ったときの表示の記憶。タブのメモリに、最後に離れた履歴の1つだけを持つ。再読み込み、別のタブ、アプリの起動では無い。
  let snapshot: HistorySnapshot | null = null;
  // 読める範囲が変わったら、記憶を捨てる(戻ったときに取得し直す)。
  rounds.onAccessChanged(() => {
    snapshot = null;
  });

  async function loadPage(
    input: HistoryInput,
    after: HistoryPageCursor | null,
  ): Promise<FetchResult<HistoryPage>> {
    const result = await content.fetchContent(({ userId }) =>
      queries.page({ input, userId, after }),
    );
    if (result.status !== "ok") return result;
    return { status: "ok", data: historyPageOf(result.data) };
  }

  const exportPage = (input: HistoryInput, ids: readonly string[] | null) =>
    content.fetchContent(({ userId }) =>
      queries.exportPage({ input, userId, ids, size: EXPORT_PAGE_SIZE }),
    );

  // 条件に合うラウンドを、出力の時点のサーバーの値で、500件ずつ受け取ってCSVにする。成功の値はCSVのファイルで、対象0件はnull。
  async function exportRounds({
    input,
    isCurrent,
  }: ExportRequest): Promise<FetchResult<Blob | null>> {
    // 項目を持ち続けないよう、応答は1つの変数に上書きする。
    let page = await exportPage(input, null);
    if (page.status !== "ok") return page;
    if (!isCurrent()) return EXPORT_FAILED;
    const faces = await rounds.fetchTargetFaces();
    if (faces.status !== "ok") return faces;
    const csv = createCsvFile(faces.data);
    csv.append(page.data.items);
    const { ids } = page.data;
    for (
      let received = EXPORT_PAGE_SIZE;
      received < ids.length;
      received += EXPORT_PAGE_SIZE
    ) {
      if (!isCurrent()) return EXPORT_FAILED;
      page = await exportPage(
        input,
        ids.slice(received, received + EXPORT_PAGE_SIZE),
      );
      if (page.status !== "ok") return page;
      csv.append(page.data.items);
    }
    return { status: "ok", data: csv.toFile() };
  }

  // 今の場所のハッシュ(設定パネルの表示)。
  const hashOfHere = () => {
    const here = deps.pageNavigation.here();
    const index = here.indexOf("#");
    return index < 0 ? "" : here.slice(index);
  };

  return {
    loadPage,
    // 「チーム」「ユーザー」の選択肢。
    loadPeople: (): Promise<FetchResult<People>> => deps.teams.fetchPeople(),
    exportRounds,
    // CSVのファイルの名前。呼んだ時点の端末の日時から作る。
    csvFileName: () => csvFileNameOf(clock),
    // 記憶した条件。記憶が無い、読めない、別の利用者のものなら既定。保存値を書くのはこの単位だけで、項目ごとの形は検査しない。
    readInput(): HistoryInput {
      const stored = view.read();
      return stored?.userId === identity.read()
        ? stored.input
        : DEFAULT_HISTORY_INPUT;
    },
    writeInput(input: HistoryInput): void {
      view.write({ userId: identity.read(), input });
    },
    recall: (): HistorySnapshot | null => snapshot,
    remember(next: HistorySnapshot | null): void {
      snapshot = next;
    },
    // 開いた履歴のURLに戻りの印を付ける。今のハッシュ(設定パネルの表示)を保つ。落とすと、ハッシュ付きで開いた履歴で設定パネルが閉じる。
    markReturn: () =>
      deps.pageNavigation.replace(ROUNDS_HISTORY_RETURN_PATH + hashOfHere()),
    whenOnline: whenOnlineOf(deps.connectivity),
  };
}
