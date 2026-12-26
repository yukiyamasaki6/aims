// 詳細の画面の開く手順。取得(`refresh`)を呼ぶ時点と、自分が呼んだ結果からの表示を持つ。取得してよいかの判断は、記録の持ち主の内側にある。
// 呼ぶ時点は、開くとき(画面を移る前の準備)、「延期」の後に表示できる内容が無くなったとき(作成の拒否)、利用者の再試行の3つ。オフラインの表示の間の通信の復帰は、画面の効果(`useRoundOpening`)が再試行を呼ぶ。
// 作成が未確定で「延期」が返ったラウンドは、端末の作成の内容で表示できるため、作成が確定しても呼び直さない(サーバーの内容は次の一括の取得で入る)。
import type { FetchResult } from "@/action";
import type { Preparation } from "@/shell";
import type { RefreshResult, RoundRecords, RoundView } from "../ledger";

// 詳細の画面の表示。表示できるときは、記録の持ち主の値(`shown`)をそのまま持つ。
type OpeningView =
  | { kind: "loading" }
  | Extract<RoundView, { kind: "shown" }>
  | { kind: "not-found" }
  // retrying: 失敗を表示したまま取り直している間。
  | { kind: "offline" | "error"; retrying: boolean };

export type OpeningDeps = {
  records: Pick<RoundRecords, "round" | "watchRound" | "refresh">;
  // 的の一覧の取得(写しの持ち主が写しを書き、記録の持ち主がその通知で表示を導き直す)。
  fetchTargetFaces: () => Promise<FetchResult<unknown>>;
};

export type RoundOpening = {
  // 手順を始める。ラウンドの通知の購読を始め、まだ取得を呼んでいなければ1度呼ぶ。止めた手順をもう一度始めると、続きから引き継ぐ。
  start(): void;
  // 手順を止める。購読をやめ、新しい取得を始めない。
  stop(): void;
  // 利用者の再試行。ラウンドを取り直し、的が足りなければ的も取り直す。
  retry(): void;
  view(): OpeningView;
  // 開く準備が済んだか。表示が読み込み中でないか、呼んだ取得が全て返った。
  prepared(): boolean;
  watch(listener: () => void): () => void;
};

const LOADING: OpeningView = { kind: "loading" };
const NOT_FOUND: OpeningView = { kind: "not-found" };
const OFFLINE: OpeningView = { kind: "offline", retrying: false };
const ERROR: OpeningView = { kind: "error", retrying: false };
const RETRYING_OFFLINE: OpeningView = { kind: "offline", retrying: true };
const RETRYING_ERROR: OpeningView = { kind: "error", retrying: true };

// 失敗の結果を表示にする。結果待ち、延期、成功・見つからない(結果が記録にまだ現れていない)は読み込み中。
function failureView(result: string | null): OpeningView {
  if (result === "offline") return OFFLINE;
  if (result === "error") return ERROR;
  return LOADING;
}

// ラウンドの値と、自分が呼んだ取得の最新の結果から、表示を決める。結果がnullは、結果待ちか、まだ呼んでいない。
function openingViewOf(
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

function createRoundOpening(
  roundId: string,
  deps: OpeningDeps,
): RoundOpening {
  const { records } = deps;
  const listeners = new Set<() => void>();
  let stopWatch: (() => void) | null = null;
  // 最後に始めたラウンドの取得。まだ呼んでいなければnull。取得ごとに新しい値にし、重なった古い取得の結果を捨てる。
  let roundRequest: object | null = null;
  let roundResult: RefreshResult | null = null;
  // 的の取得。的の一覧が無いときに1度だけ呼び、再試行で戻す。
  let facesRequested = false;
  let facesResult: FetchResult<unknown>["status"] | null = null;
  // 再試行を始めたときの失敗。次の表示が決まるまで、失敗を残す。
  let retried: OpeningView | null = null;

  const derived = () =>
    openingViewOf(records.round(roundId), roundResult, facesResult);
  const view = () => {
    const now = derived();
    return now.kind === "loading" && retried ? retried : now;
  };

  function refresh() {
    const request = {};
    roundRequest = request;
    roundResult = null;
    void records.refresh(roundId).then((result) => {
      if (roundRequest !== request) return;
      roundResult = result;
      changed();
    });
  }

  function fetchFaces() {
    facesRequested = true;
    facesResult = null;
    void deps.fetchTargetFaces().then((result) => {
      facesResult = result.status;
      changed();
    });
  }

  function changed() {
    // 止めている間に届いた結果では、次の取得を始めない。
    if (stopWatch) proceed();
    if (derived().kind !== "loading") retried = null;
    for (const listener of [...listeners]) listener();
  }

  function proceed() {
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
  }

  function retry() {
    const failed = view();
    if (failed.kind === "offline") retried = RETRYING_OFFLINE;
    if (failed.kind === "error") retried = RETRYING_ERROR;
    facesRequested = false;
    facesResult = null;
    refresh();
    changed();
  }

  return {
    start() {
      stopWatch = records.watchRound(roundId, changed);
      if (!roundRequest) refresh();
      changed();
    },
    stop() {
      stopWatch?.();
      stopWatch = null;
    },
    retry,
    view,
    prepared: () =>
      derived().kind !== "loading" ||
      (roundResult !== null && (!facesRequested || facesResult !== null)),
    watch(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// 画面の準備の結果(開く手順)を受け取る鍵。
export const roundKeyOf = (roundId: string) => `round:${roundId}`;

// 詳細の画面の準備。開く手順を始め、準備が済んだら止めて渡し、画面が引き継ぐ。
// 端末の記録で表示が決まれば待たない。
export function prepareRound(roundId: string, deps: OpeningDeps): Preparation {
  const opening = createRoundOpening(roundId, deps);
  const key = roundKeyOf(roundId);
  opening.start();
  if (opening.prepared()) {
    opening.stop();
    return { key, result: opening };
  }
  return {
    key,
    result: new Promise<RoundOpening>((resolve) => {
      const unwatch = opening.watch(() => {
        if (!opening.prepared()) return;
        unwatch();
        opening.stop();
        resolve(opening);
      });
    }),
  };
}
