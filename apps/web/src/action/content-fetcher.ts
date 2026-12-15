import type { QueryOutcome } from "@/server";
import type { Clock, Connectivity } from "@/signals";
import type { FetchFailure } from "./fetch-result";
import { FETCH_TIMEOUT_MS, TIMED_OUT, withTimeLimit } from "./time-limit";

// サインインの状態の読み取り。確かめられないときはunknownを返し、例外は投げない。
export type SessionReading =
  | { status: "authenticated"; userId: string }
  | { status: "unauthenticated" }
  | { status: "unknown" };

// 通信が要る操作が頼む、サインインの状態の読み取り。型はこの単位が定め、実物(セッションの読み手)は入口が渡す。
// refreshが真なら、セッションの更新を強制して確かめる。
export type SignedInReader = {
  readSession(options?: { refresh?: boolean }): Promise<SessionReading>;
};

type Session = { userId: string };

// 取得・操作の結果。成功には、通信に使ったセッションの利用者を添える。
export type ContentResult<T> =
  | { status: "ok"; data: T; userId: string }
  | FetchFailure;

// 通信が要る1回の取得・操作の実行。runはサーバーへの問い合わせか書き込みで、確かめたセッションを受け取る。
// 例外: 投げない(runが投げても、結果のerrorかofflineにする)。
export type ContentFetcher = {
  fetchContent<T>(
    run: (session: Session) => PromiseLike<QueryOutcome<T>>,
  ): Promise<ContentResult<T>>;
};

// オフラインでは送らない、サインインを確かめる、時間の上限を持つ、結果を成功・オフライン・失敗で返し不明を成功にしない、を共通に持つ実行。
export function createContentFetcher(deps: {
  sessionReader: SignedInReader;
  connectivity: Connectivity;
  clock: Clock;
}): ContentFetcher {
  const { sessionReader, connectivity, clock } = deps;

  function failureNow(): FetchFailure {
    // 取得中に回線が落ちてオフラインになっていればofflineにし、復帰のonlineイベントで再取得できるようにする。それ以外は原因を断定せずerrorにする。
    return connectivity.isOffline()
      ? { status: "offline" }
      : { status: "error" };
  }

  // サインインの状態を確かめる。認証済みでなければ、取得の結果をfailureで返す。
  // 未認証も通常の失敗にする。サインインの画面へ移すのはセッションの見張りである。
  async function confirmSession(
    opts: { refresh?: boolean } = {},
  ): Promise<{ session: Session } | { failure: FetchFailure }> {
    const reading = await sessionReader.readSession(opts);
    if (reading.status === "unknown") return { failure: failureNow() };
    if (reading.status === "unauthenticated") {
      return { failure: { status: "error" } };
    }
    return { session: { userId: reading.userId } };
  }

  // 確かめたセッションで問い合わせ、runの中では読み直さない。
  // 認証の拒否が返ったら、更新を強制してセッションを確かめ、認証済みなら新しいセッションで1回だけ取り直す。
  async function load<T>(
    run: (session: Session) => PromiseLike<QueryOutcome<T>>,
  ): Promise<ContentResult<T>> {
    if (connectivity.isOffline()) return { status: "offline" };
    let confirmed = await confirmSession();
    if ("failure" in confirmed) return confirmed.failure;
    try {
      let outcome = await run(confirmed.session);
      if (outcome.status === "auth-rejected") {
        confirmed = await confirmSession({ refresh: true });
        if ("failure" in confirmed) return confirmed.failure;
        outcome = await run(confirmed.session);
      }
      // 認証の拒否が残ったものも、ほかの失敗と同じに扱う。
      if (outcome.status !== "ok") return failureNow();
      return {
        status: "ok",
        data: outcome.data,
        userId: confirmed.session.userId,
      };
    } catch {
      return failureNow();
    }
  }

  // 全体をFETCH_TIMEOUT_MSで打ち切り、打ち切った時点の通信の可否でofflineかerrorにする(遅れて届いた結果は捨てる)。
  async function fetchContent<T>(
    run: (session: Session) => PromiseLike<QueryOutcome<T>>,
  ): Promise<ContentResult<T>> {
    const raced = await withTimeLimit(clock, FETCH_TIMEOUT_MS, load(run));
    return raced === TIMED_OUT ? failureNow() : raced;
  }

  return { fetchContent };
}
