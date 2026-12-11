// 詳細の画面の開く手順。取得(`refresh`)を呼ぶ時点と、自分が呼んだ結果からの表示を持つ。取得してよいかの判断は、記録の持ち主の内側にある。
// 呼ぶ時点は4つ。開いたとき、「延期」の後に表示できる内容が無くなったとき(作成の拒否)、利用者の再試行、オフラインの表示の間の通信の復帰。止めた後に届いた結果は使わない。
// 作成が未確定で「延期」が返ったラウンドは、端末の作成の内容で表示できるため、作成が確定しても呼び直さない(サーバーの内容は次の一括の取得で入る)。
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

export function createRoundOpening(
  roundId: string,
  deps: OpeningDeps,
): RoundOpening {
  const { records } = deps;
  const listeners = new Set<() => void>();
  let active = false;
  let stopWatch: (() => void) | null = null;
  let roundResult: RefreshResult | null = null;
  // 的の取得。的の一覧が無いときに1度だけ呼び、再試行で戻す。
  let facesRequested = false;
  let facesResult: FetchResult<unknown>["status"] | null = null;
  let stopOnline: (() => void) | null = null;

  const view = () =>
    openingViewOf(records.round(roundId), roundResult, facesResult);

  function refresh() {
    roundResult = null;
    void records.refresh(roundId).then((result) => {
      if (!active) return;
      roundResult = result;
      changed();
    });
  }

  function fetchFaces() {
    facesRequested = true;
    facesResult = null;
    void deps.fetchTargetFaces().then((result) => {
      if (!active) return;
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
    // 作成が拒否されて端末の作成の内容が無くなった。取得して、見つからないことを確かめる。
    if (
      round.kind === "unready" &&
      round.missing === "round" &&
      roundResult === "deferred"
    ) {
      refresh();
    }
    if (
      round.kind === "unready" &&
      round.missing === "targetFaces" &&
      !facesRequested
    ) {
      fetchFaces();
    }
    syncOnlineWatch(view());
    for (const listener of [...listeners]) listener();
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
      stopWatch = records.watchRound(roundId, changed);
      refresh();
      changed();
    },
    stop() {
      active = false;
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
