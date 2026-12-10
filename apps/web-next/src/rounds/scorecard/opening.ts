// 詳細の画面の開く手順。取得(`refresh`)を呼ぶ時点と、自分が呼んだ結果からの表示を持つ。取得してよいかの判断は、記録の持ち主の内側にある。
// 呼ぶ時点は4つ。開いたとき、「延期」が返った後の通知、利用者の再試行、オフラインの表示の間の通信の復帰。
// 開いている間に同時に持つ実行中の取得は1つまでで、再試行だけは、実行中でも新しい取得を始め、前の結果を使わない。止めた後に届いた結果も使わない。
import type { FetchResult, WhenOnline } from "@/action";
import type { RefreshResult, RoundRecords, RoundView } from "../ledger";

// 詳細の画面の表示。表示できるときは、記録の持ち主の値(`shown`)をそのまま持つ。
export type OpeningView =
  | { kind: "loading" }
  | Extract<RoundView, { kind: "shown" }>
  | { kind: "not-found" }
  | { kind: "offline" }
  | { kind: "error" };

export type OpeningDeps = {
  records: Pick<RoundRecords, "round" | "watchRound" | "refresh">;
  // 的の一覧の取得(写しの持ち主が写しを書き、記録の持ち主がその通知で表示を導き直す)。
  fetchTargetFaces: () => Promise<FetchResult<unknown>>;
  whenOnline: WhenOnline;
};

export type RoundOpening = {
  // 手順を始める。取得を1度呼び、ラウンドの通知の購読を始める。
  start(): void;
  // 手順を捨てる。購読と通信の復帰の待ちをやめ、後から届いた結果を使わない。
  stop(): void;
  // 利用者の再試行。ラウンドを取り直し、的が足りなければ的も取り直す。
  retry(): void;
  view(): OpeningView;
  watch(listener: () => void): () => void;
};

const LOADING: OpeningView = { kind: "loading" };
const NOT_FOUND: OpeningView = { kind: "not-found" };
const OFFLINE: OpeningView = { kind: "offline" };
const ERROR: OpeningView = { kind: "error" };

// 失敗の結果を表示にする。結果待ち、延期、成功・見つからない(結果が記録にまだ現れていない)は読み込み中。
function failureView(result: string | null): OpeningView {
  if (result === "offline") return OFFLINE;
  if (result === "error") return ERROR;
  return LOADING;
}

// ラウンドの値と、自分が呼んだ取得の最新の結果から、表示を決める。結果がnullは、結果待ちか、まだ呼んでいない。
export function openingViewOf(
  round: RoundView,
  roundResult: RefreshResult | null,
  facesResult: FetchResult<unknown>["status"] | null,
): OpeningView {
  switch (round.kind) {
    case "loading":
      return LOADING;
    case "shown":
      return round;
    case "gone":
      return NOT_FOUND;
    case "unready":
      return failureView(round.missing === "round" ? roundResult : facesResult);
  }
}

// 的が足りないか。的の一覧が無い、または表示する距離が指す的が一覧に無い。
function lacksTargetFaces(round: RoundView): boolean {
  if (round.kind === "unready") return round.missing === "targetFaces";
  if (round.kind !== "shown") return false;
  const ids = new Set(round.targetFaces.map((face) => face.id));
  return round.state.distances.some((d) => !ids.has(d.target_face_id));
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: 手順の可変の状態(実行中の取得、結果、通知、復帰の待ち)を閉じ込めるファクトリで、内側の関数は個々に上限内である。
export function createRoundOpening(
  roundId: string,
  deps: OpeningDeps,
): RoundOpening {
  const { records } = deps;
  const listeners = new Set<() => void>();
  let active = false;
  let stopWatch: (() => void) | null = null;
  // ラウンドの取得。`run`は今の実行の番号で、番号が違う結果は使わない。
  let run = 0;
  let inFlight = false;
  // 実行中に、そのラウンドの通知が来たか。
  let noticedInFlight = false;
  // 「延期」が返り、次の通知で呼び直す。
  let waitingNotice = false;
  let roundResult: RefreshResult | null = null;
  // 的の取得。足りないときに1度だけ呼び、揃うか再試行で戻す。
  let facesRun = 0;
  let facesRequested = false;
  let facesResult: FetchResult<unknown>["status"] | null = null;
  let stopOnline: (() => void) | null = null;

  const view = () =>
    openingViewOf(records.round(roundId), roundResult, facesResult);

  function refresh() {
    run += 1;
    const mine = run;
    inFlight = true;
    noticedInFlight = false;
    roundResult = null;
    void records.refresh(roundId).then((result) => {
      if (!active || mine !== run) return;
      inFlight = false;
      roundResult = result;
      waitingNotice = result === "deferred";
      // 実行中に届いた作成の確定や拒否の通知を取りこぼさない。
      if (waitingNotice && noticedInFlight) refresh();
      changed();
    });
  }

  function fetchFaces() {
    facesRun += 1;
    const mine = facesRun;
    facesRequested = true;
    facesResult = null;
    void deps.fetchTargetFaces().then((result) => {
      if (!active || mine !== facesRun) return;
      facesResult = result.status;
      changed();
    });
  }

  // オフラインの表示の間だけ、通信の復帰を待って呼び直す。失敗の表示では、自動でやり直さない。
  function syncOnlineWatch(current: OpeningView) {
    if (current.kind !== "offline") {
      stopOnline?.();
      stopOnline = null;
      return;
    }
    if (stopOnline) return;
    let waiting = true;
    const stop = deps.whenOnline(() => {
      waiting = false;
      stopOnline = null;
      retry();
    });
    if (waiting) stopOnline = stop;
  }

  function changed() {
    if (!active) return;
    const round = records.round(roundId);
    if (!lacksTargetFaces(round)) {
      if (round.kind === "shown") facesRequested = false;
    } else if (!facesRequested) {
      fetchFaces();
    }
    syncOnlineWatch(view());
    for (const listener of [...listeners]) listener();
  }

  function noticed() {
    if (inFlight) noticedInFlight = true;
    else if (waitingNotice) refresh();
    changed();
  }

  function retry() {
    if (!active) return;
    facesRequested = false;
    facesResult = null;
    refresh();
    changed();
  }

  return {
    start() {
      if (active) return;
      active = true;
      stopWatch = records.watchRound(roundId, noticed);
      refresh();
      changed();
    },
    stop() {
      active = false;
      run += 1;
      facesRun += 1;
      inFlight = false;
      stopWatch?.();
      stopWatch = null;
      stopOnline?.();
      stopOnline = null;
    },
    retry,
    view,
    watch(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
