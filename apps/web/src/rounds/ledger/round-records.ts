// 端末の記録の所有者。端末の記録(サーバーの写しと、未送信の変更)を読み書きするのは、この所有者だけである。
// 画面は意図を渡すだけで、変更の形とIDの組立て、保存、送信、取得の受け入れは、この内側に閉じる。
// 状態(記録の表、表示の値の控え、ラウンドごとの送信の状態、一括の取得の門、保存の連鎖)は、1つのクロージャだけが持つ。
// 守る規則は3つである。
// 1. 状態は、待ちを挟まない区間でだけ読む。待ちの後は読み直す。
// 2. 意図と送信の結果は、メモリを先に変え、保存への書込みは、ラウンドごとの1本の連鎖に、メモリを変えた順で積む。取得の結果だけは、連鎖の中で保存し、その後にメモリを変える(別のタブが付けた確定の印は、保存にだけあるため)。
// 3. 送信と取得の結果は、始めたときの利用者と今の利用者が同じときだけ反映する(利用者は起動のときに決まり、替わらない。替わったときは、セッションの見張りが画面を読み込み直す)。
// 1つのタブの中の保証で、タブの間では調整しない。
import {
  type ContentFetcher,
  type SignedInReader,
  TIMED_OUT,
  withTimeLimit,
} from "@/action";
import type { Clock, Connectivity, UniqueIds, Visibility } from "@/signals";
import {
  type DistanceChanges,
  distanceDisabledOperation,
  distanceToAdd,
  distanceUpdatedOperation,
  type NewRoundInput,
  type RoundChanges,
  type RoundState,
  type RoundTables,
  roundCreatedOperation,
  roundDisabledOperation,
  roundUpdatedOperation,
  type SheetRoundInput,
  type ShotCell,
  type ShotValue,
  type SyncOperation,
  sheetRoundOperations,
  shotOperation,
  shotValueAt,
  statusOperation,
  type TargetFaceOption,
} from "../rules";
import {
  createRecordStorage,
  type RecordStorage,
} from "./browser-record-storage";
import {
  type Acceptance,
  type Applied,
  acceptBulk,
  acceptFetched,
  appendIntent,
  appendPending,
  applySendResults,
  beginFlight,
  commitFetched,
  deriveRound,
  EMPTY_RECORD,
  endFlight,
  type Flight,
  hasUnsent as hasUnsentChange,
  IDLE_GATE,
  IDLE_STREAM,
  issueBulkTicket,
  issueFetchTicket,
  isUnknownToServer,
  type LocalList,
  launchNext,
  localListOf,
  outboxOf,
  type RecordSendResult,
  type RefreshResult,
  type RoundRecord,
  type RoundView,
  recordOfStored,
  refreshPlan,
  resendWaiting,
  retireItems,
  type SendStream,
  type SyncFailure,
  settleFailed,
  settleSucceeded,
} from "./core";
import {
  createRoundFetcher,
  type RoundFetcher,
  type RoundReadDatabase,
} from "./round-fetcher";
import {
  createRoundSender,
  type RoundSender,
  type RoundWriteDatabase,
  type SendOutcome,
} from "./round-sender";

// 的の一覧。`rounds/reference`の的の一覧と同じ形(写しの読取り、取得、写しが書かれた通知)を、構造の型で受け取る。
// 取得の結果は読まない(写しを書くのは的の一覧の持ち主で、書いたことは`watch`で知る)。
export type TargetFaceSource = {
  saved(): TargetFaceOption[] | null;
  fetch(): Promise<unknown>;
  watch(listener: () => void): () => void;
};

export type RoundRecordsDeps = {
  storage: RecordStorage;
  sender: RoundSender;
  fetcher: RoundFetcher;
  sessionReader: SignedInReader;
  connectivity: Connectivity;
  visibility: Visibility;
  clock: Clock;
  ids: UniqueIds;
  targetFaces: TargetFaceSource;
  // 送った変更をサーバーが受け付けた(送信の応答が成功)たびに、1回呼ぶ。
  onAccepted: () => void;
};

export type RoundRecords = {
  // 利用者と保存
  // サインイン済みの文書の起動時に、端末の識別情報の利用者で始める。1度だけ呼ぶ。端末の記録の読み込み、送信、一括の取得のきっかけを始める。始めるまで、記録を持たず、取得も送信もしない。
  start(userId: string): void;
  // 始めた利用者。始める前はnull。
  user(): string | null;
  // 利用者の記録を、端末の保存から消す(退会)。今の利用者なら、メモリからも消して通知する。保存の連鎖の後に消す。
  eraseUser(userId: string): Promise<void>;
  // 呼んだ時点までの変更の保存の完了を待つ。その後に生じた変更は待たない。拒否しない。
  settled(): Promise<void>;
  // 保存の形式が新しい版に替わった(別のタブで、保存の形を上げる版が開いた)。
  onOutdated(listener: () => void): void;

  // 表示(購読は通知だけを行い、取得を始めない)
  round(roundId: string): RoundView;
  watchRound(roundId: string, listener: () => void): () => void;
  // 端末の一覧。読み込みの前はnull。
  list(): LocalList | null;
  watchList(listener: () => void): () => void;

  // 意図(待ちを挟まない)。作成以外は、`round(roundId)`が`shown`のときに呼ぶ。そうでなければ投げる。
  create(input: NewRoundInput): { roundId: string };
  // 写真から読んだラウンドを、ラウンド・距離・矢をまとめて足す(`rules`の`sheetRoundOperations`)。1回の保存で入る。
  createFromSheet(input: SheetRoundInput): { roundId: string };
  setShot(
    roundId: string,
    cell: ShotCell,
    value: ShotValue | null,
  ): Applied & { before: ShotValue | null };
  // 並び順で最後の距離の内容を引き継いだ距離を足す(`rules`の`distanceToAdd`)。
  addDistance(roundId: string): Applied & { distanceId: string };
  changeDistance(
    roundId: string,
    distanceId: string,
    changes: DistanceChanges,
  ): Applied;
  removeDistance(roundId: string, distanceId: string): Applied;
  changeConfig(roundId: string, changes: RoundChanges): Applied;
  complete(roundId: string): Applied;
  // 削除。表示できるラウンドは、ほかの意図と同じに扱う。読み込みの後で、端末に表示できる内容が無いラウンド(履歴のカードから消す、完了して保持していないラウンド)にも、削除の変更を足す(すぐ見つからないになり、一覧から消え、送信は持ち主が行う)。読み込みの前は投げる。
  remove(roundId: string): void;

  // 取得と保持
  refresh(roundId: string): Promise<RefreshResult>;
  // 呼んだ時点の、このタブの記録の未送信の変更の有無。錠ではない。
  hasUnsent(roundId: string): boolean;
  // このタブの未送信の変更を、送り直しの待機を待たずに送り、送り終わったら解決する。拒否しない。上限は持たず、呼び出し側が区切る。
  // what: 送り終わりを待つ変更。creationは作成だけ、allは待つ間に足されたものを含む全て。サーバーに拒否されて捨てた変更も、送り終わりと数える。
  sent(roundId: string, what: "creation" | "all"): Promise<void>;
  // 写しと未送信の変更を、メモリと端末の保存から外し、通知する。
  forget(roundId: string): void;
};

// 端末の記録の読み込みが終わっていない。購読する画面が同じ値で描き直さないよう、同じ参照を返す。
const LOADING: RoundView = { kind: "loading" };

// 送れなかったとき(サインインしていない、確かめられない、記録の利用者と違う、時間の上限を超えた)は、種類の分からない失敗として送り直す。
const NOT_SENT: SendOutcome = { ok: false, failure: {} };

// 1回の送信(サインインの確認を含む)の待ちの上限。回線はあるが応答が返らないとき、そのラウンドの送信が止まり続けないようにする。
// 取得の上限(`FETCH_TIMEOUT_MS`)より長くする(書き込みは、読み込みより遅くても成功しうるため)。
// 打ち切った要求は、サーバーで効いていても、同じイベントIDの再送で同じ結果が返る。
export const SEND_TIMEOUT_MS = 30_000;

// 導いた表示の値の控え。記録と的の一覧が同じ参照の間は、導き直さない(最大の構成でも、通知のたびに全体を導き直さないため)。
type Derived = {
  record: RoundRecord | undefined;
  faces: TargetFaceOption[] | null;
  view: RoundView;
  tables: RoundTables | null;
};

const ignore = () => {};

export function createRecordsOwner(deps: RoundRecordsDeps): RoundRecords {
  const {
    storage,
    sender,
    fetcher,
    sessionReader,
    connectivity,
    visibility,
    clock,
    ids,
    targetFaces,
    onAccepted,
  } = deps;
  // 始める前はnull。
  let user: string | null = null;
  let loaded = false;
  let markLoaded = ignore;
  const ready = new Promise<void>((resolve) => {
    markLoaded = resolve;
  });
  let faces: TargetFaceOption[] | null = null;
  const records = new Map<string, RoundRecord>();
  const derived = new Map<string, Derived>();
  // 端末の一覧の控え。記録が変わるとnullにし、次に読まれたときに導き直す(購読が無ければ導かない)。
  let localList: LocalList | null = null;
  const streams = new Map<string, SendStream>();
  // ラウンドごとの保存の連鎖の末尾。末尾は拒否しない。
  const chains = new Map<string, Promise<void>>();
  let gate = IDLE_GATE;
  const roundListeners = new Set<{ roundId: string; listener: () => void }>();
  const listListeners = new Set<() => void>();
  const outdatedListeners = new Set<() => void>();
  const newId = () => ids.next();

  storage.onOutdated(() => {
    for (const listener of [...outdatedListeners]) listener();
  });

  function recordOf(roundId: string): RoundRecord {
    return records.get(roundId) ?? EMPTY_RECORD;
  }

  // 同じラウンドの保存を、積んだ順に1つずつ行う。前が失敗しても次を止めない(失敗は積んだ側へ返す)。別のラウンドは待たない。
  function inChain(roundId: string, run: () => Promise<void>): Promise<void> {
    const result = (chains.get(roundId) ?? Promise.resolve()).then(run);
    const tail = result.then(ignore, ignore);
    chains.set(roundId, tail);
    void tail.then(() => {
      if (chains.get(roundId) === tail) chains.delete(roundId);
    });
    return result;
  }

  function settledChains(): Promise<unknown> {
    return Promise.all([...chains.values()]);
  }

  function watchRound(roundId: string, listener: () => void): () => void {
    const entry = { roundId, listener };
    roundListeners.add(entry);
    return () => {
      roundListeners.delete(entry);
    };
  }

  function notifyAll() {
    for (const { listener } of [...roundListeners]) listener();
    for (const listener of [...listListeners]) listener();
  }

  // 記録が変わった。購読者へ1回ずつ知らせ、送る変更があれば送る。
  function changed(roundId: string) {
    localList = null;
    for (const entry of [...roundListeners]) {
      if (entry.roundId === roundId) entry.listener();
    }
    for (const listener of [...listListeners]) listener();
    pump(roundId);
  }

  function deriveOf(roundId: string): Derived {
    const record = records.get(roundId);
    const cached = derived.get(roundId);
    if (cached && cached.record === record && cached.faces === faces) {
      return cached;
    }
    const next = { record, faces, ...deriveRound(record, faces) };
    derived.set(roundId, next);
    return next;
  }

  // 始めた後の利用者。始める前に記録を作る・保存する経路は無い(型の絞り込み)。
  function owner(): string {
    if (user === null) throw new Error("記録の所有者が始まっていません。");
    return user;
  }

  // 意図の変更を、保存の連鎖へ積む。写しは、書く時点のメモリから読む(先に積んだ取得が見つからないとしていれば、写しを保存しない)。
  function persist(roundId: string, operations: readonly SyncOperation[]) {
    const userId = owner();
    void inChain(roundId, () =>
      storage.append(roundId, userId, operations, records.get(roundId)?.base),
    );
  }

  // 意図の1回の呼出し。今の状態と的を読み、変更を作り、メモリへ足し、1回通知する。待ちを挟まない。
  function intend(
    roundId: string,
    make: (state: RoundState) => SyncOperation,
  ): Applied {
    const { record, view, tables } = deriveOf(roundId);
    if (view.kind !== "shown" || record === undefined || tables === null) {
      throw new Error("表示できないラウンドへは、意図を渡せません。");
    }
    const next = appendIntent(
      { roundId, record, tables },
      make(view.state),
      view.targetFaces,
      newId,
    );
    records.set(roundId, next.record);
    // 足した後の表は、記録から導き直した表と同じなので、控えにして導き直さない。削除したラウンドは、見つからないとして導き直す。
    if (next.applied.state.roundDisabled) {
      derived.delete(roundId);
    } else {
      derived.set(roundId, {
        record: next.record,
        faces: view.targetFaces,
        view: {
          kind: "shown",
          state: next.applied.state,
          targetFaces: view.targetFaces,
        },
        tables: next.tables,
      });
    }
    persist(roundId, next.operations);
    changed(roundId);
    return next.applied;
  }

  // 送る前に、サインインと利用者を確かめる。別の利用者の変更を、ほかの利用者の認証で送らないため。
  async function sendAsUser(entries: Flight["entries"]): Promise<SendOutcome> {
    const reading = await sessionReader.readSession();
    if (reading.status !== "authenticated" || reading.userId !== user) {
      return NOT_SENT;
    }
    return sender.send(entries);
  }

  // 上限(`SEND_TIMEOUT_MS`)を超えたら、遅れて届く結果を捨て、送れなかったとする。
  async function sendWithinLimit(
    entries: Flight["entries"],
  ): Promise<SendOutcome> {
    const raced = await withTimeLimit(
      clock,
      SEND_TIMEOUT_MS,
      sendAsUser(entries),
    );
    return raced === TIMED_OUT ? NOT_SENT : raced;
  }

  function succeeded(
    roundId: string,
    stream: SendStream,
    flight: Flight,
    results: RecordSendResult[],
  ) {
    const applied = applySendResults(
      recordOf(roundId),
      flight.entries.map((entry) => entry.eventId),
      results,
    );
    streams.set(roundId, settleSucceeded(stream));
    records.set(roundId, applied.record);
    void inChain(roundId, () =>
      storage.settle(applied.confirmed, applied.ineffective),
    );
    changed(roundId);
    // 効かなかった変更か項目があれば、サーバーの内容へ戻すため取り直す。
    if (applied.diverged) void refresh(roundId);
  }

  function failed(
    roundId: string,
    stream: SendStream,
    flight: Flight,
    failure: SyncFailure,
  ) {
    const settled = settleFailed(stream, flight, failure);
    streams.set(roundId, settled.stream);
    const { next } = settled;
    switch (next.type) {
      case "retry": {
        // 待ち始めた要求が、待機の時間の後も待っているときだけ送り直す(通信の復帰で送り直した後の古い時計は何もしない)。
        const waiting = settled.stream.flight;
        clock.after(next.delayMs, () => {
          if (streams.get(roundId)?.flight === waiting) resend(roundId);
        });
        return;
      }
      case "discard":
        records.set(roundId, retireItems(recordOf(roundId), next.eventIds));
        void inChain(roundId, () => storage.settle([], next.eventIds));
        changed(roundId);
        return;
      case "isolate":
        pump(roundId);
    }
  }

  async function attempt(roundId: string, flight: Flight) {
    const outcome = await sendWithinLimit(flight.entries);
    if (outcome.ok) onAccepted();
    const stream = streams.get(roundId);
    // 保持を終えたか退会で消したラウンドの、前から送っていた結果は、反映する記録がもう無いので何もしない。
    if (stream?.flight !== flight) return;
    if (outcome.ok) succeeded(roundId, stream, flight, outcome.results);
    else failed(roundId, stream, flight, outcome.failure);
  }

  function launch(
    roundId: string,
    launched: { stream: SendStream; flight: Flight } | null,
  ) {
    if (!launched) return;
    streams.set(roundId, launched.stream);
    void attempt(roundId, launched.flight);
  }

  // ラウンドの次の要求を始める。要求は同時に1本までで、応答か待機が終わるまで後続を送らない。オフラインでは始めない。
  function pump(roundId: string) {
    if (connectivity.isOffline()) return;
    const record = records.get(roundId);
    if (!record) return;
    launch(
      roundId,
      launchNext(streams.get(roundId) ?? IDLE_STREAM, outboxOf(record)),
    );
  }

  // 待機中の要求を送り直す。オフラインでは送らず、待機のままにする(通信の復帰で送り直す)。
  function resend(roundId: string) {
    if (connectivity.isOffline()) return;
    const stream = streams.get(roundId);
    if (stream) launch(roundId, resendWaiting(stream));
  }

  function pumpAll() {
    for (const roundId of [...records.keys()]) pump(roundId);
  }

  // 取得の結果を受け入れる。連鎖の中で保存し、その完了の後にメモリを変える。
  function commit(
    roundId: string,
    fetchedBy: string,
    acceptance: Acceptance,
  ): Promise<void> {
    return inChain(roundId, async () => {
      await storage.commit(
        roundId,
        fetchedBy,
        acceptance.base,
        acceptance.covered,
      );
      records.set(
        roundId,
        commitFetched(recordOf(roundId), acceptance.base, acceptance.covered),
      );
      changed(roundId);
    });
  }

  // 1つのラウンドの取得。取得してよいかを内側で判断し、届いた順に受け入れる。
  async function refresh(roundId: string): Promise<RefreshResult> {
    await ready;
    const record = records.get(roundId);
    const plan = refreshPlan(record);
    if (plan !== "fetch") return plan;
    const ticket = issueFetchTicket(record);
    const result = await fetcher.round(roundId);
    if (result.status !== "ok") return result.status;
    const acceptance = acceptFetched(ticket, {
      currentUser: owner(),
      fetchedBy: result.userId,
      data: result.data,
    });
    if (acceptance) await commit(roundId, result.userId, acceptance);
    return result.data === null ? "not-found" : "ok";
  }

  // 一括の取得。対象と確定の印は保存から読み、的の一覧の取得を並べる。的とラウンドは別々に受け入れ、組の成否を揃えない。
  // 取得の失敗では何もしない(次のきっかけで取り直す)。
  async function refreshAll(): Promise<void> {
    await ready;
    const stored = await storage.load(owner());
    const ticket = issueBulkTicket(stored, records);
    const [result] = await Promise.all([
      fetcher.rounds(ticket.targets),
      targetFaces.fetch(),
    ]);
    if (result.status !== "ok") return;
    const accepted = acceptBulk(ticket, {
      currentUser: owner(),
      fetchedBy: result.userId,
      data: result.data,
    });
    if (!accepted) return;
    await Promise.all(
      [...accepted].map(([roundId, acceptance]) =>
        commit(roundId, result.userId, acceptance),
      ),
    );
  }

  // 一括の取得は同時に1回までにし、実行中に届いたきっかけは、完了後に1回だけやり直す。
  // 失敗しても門を開ける(閉じたままだと、以後のきっかけで取得しない)。
  async function runBulk() {
    let again = true;
    while (again) {
      await refreshAll().then(ignore, ignore);
      const end = endFlight(gate);
      gate = end.gate;
      again = end.again;
    }
  }

  function requestBulk() {
    const begin = beginFlight(gate);
    gate = begin.gate;
    if (begin.run) void runBulk();
  }

  // 端末の記録の読み込みの前に、未送信が無いと誤らないよう、読み込みを待つ。
  async function sent(
    roundId: string,
    what: "creation" | "all",
  ): Promise<void> {
    await ready;
    const remains = what === "all" ? hasUnsentChange : isUnknownToServer;
    resend(roundId);
    pump(roundId);
    if (!remains(recordOf(roundId))) return;
    await new Promise<void>((resolve) => {
      const stop = watchRound(roundId, () => {
        if (remains(recordOf(roundId))) return;
        stop();
        resolve();
      });
    });
  }

  // 通信の復帰。送り直しの待機を待たずに送り、一括の取得を行う。
  function resume() {
    for (const roundId of [...streams.keys()]) resend(roundId);
    pumpAll();
    requestBulk();
  }

  async function load() {
    const groups = await storage.load(owner());
    for (const [roundId, group] of groups) {
      records.set(roundId, recordOfStored(group));
    }
    loaded = true;
    markLoaded();
    localList = null;
    notifyAll();
    pumpAll();
  }

  return {
    start(userId) {
      user = userId;
      void load();
      requestBulk();
      connectivity.onOnline(resume);
      visibility.onVisible(requestBulk);
      // 的の写しが書かれたら、表示の値を評価し直す(的が無い表示が、的のある表示に替わる)。
      targetFaces.watch(() => {
        faces = targetFaces.saved();
        notifyAll();
      });
      faces = targetFaces.saved();
    },
    user: () => user,
    async eraseUser(userId) {
      if (userId === user) {
        records.clear();
        streams.clear();
        localList = null;
        notifyAll();
      }
      await settledChains();
      await storage.erase(userId);
    },
    async settled() {
      await settledChains();
    },
    onOutdated(listener) {
      outdatedListeners.add(listener);
    },

    round: (roundId) => (loaded ? deriveOf(roundId).view : LOADING),
    watchRound,
    list() {
      if (!loaded) return null;
      localList ??= localListOf(records);
      return localList;
    },
    watchList(listener) {
      listListeners.add(listener);
      return () => {
        listListeners.delete(listener);
      };
    },

    create(input) {
      const operation = roundCreatedOperation(input, newId, owner());
      const { roundId } = operation;
      records.set(roundId, appendPending(EMPTY_RECORD, [operation]));
      persist(roundId, [operation]);
      changed(roundId);
      return { roundId };
    },
    createFromSheet(input) {
      const operations = sheetRoundOperations(input, newId, owner());
      const [created] = operations;
      if (created.type !== "round.created")
        throw new Error("作成の操作が先頭にありません。");
      const { roundId } = created;
      records.set(roundId, appendPending(EMPTY_RECORD, operations));
      persist(roundId, operations);
      changed(roundId);
      return { roundId };
    },
    setShot(roundId, cell, value) {
      let before: ShotValue | null = null;
      const applied = intend(roundId, (state) => {
        before = shotValueAt(state.shots, cell);
        return shotOperation(cell, value, newId());
      });
      return { ...applied, before };
    },
    addDistance(roundId) {
      let distanceId = "";
      const applied = intend(roundId, (state) => {
        const added = distanceToAdd(state.distances, {
          id: newId(),
          eventId: newId(),
          roundId,
        });
        distanceId = added.distance.id;
        return added.operation;
      });
      return { ...applied, distanceId };
    },
    changeDistance: (roundId, distanceId, changes) =>
      intend(roundId, () =>
        distanceUpdatedOperation(distanceId, changes, newId()),
      ),
    removeDistance: (roundId, distanceId) =>
      intend(roundId, () => distanceDisabledOperation(distanceId, newId())),
    changeConfig: (roundId, changes) =>
      intend(roundId, () => roundUpdatedOperation(roundId, changes, newId())),
    complete: (roundId) =>
      intend(roundId, () => statusOperation(roundId, "completed", newId())),
    remove(roundId) {
      const disable = () => roundDisabledOperation(roundId, newId());
      if (!loaded || deriveOf(roundId).view.kind === "shown") {
        intend(roundId, disable);
        return;
      }
      const operations = [disable()];
      records.set(roundId, appendPending(recordOf(roundId), operations));
      persist(roundId, operations);
      changed(roundId);
    },

    refresh,
    hasUnsent: (roundId) => hasUnsentChange(recordOf(roundId)),
    sent,
    forget(roundId) {
      records.delete(roundId);
      streams.delete(roundId);
      changed(roundId);
      const userId = owner();
      void inChain(roundId, () => storage.drop(roundId, userId));
    },
  };
}

// `rounds`の生成関数が呼ぶ、記録の持ち主の生成。外部との接続(端末の保存、送信、写しの取得)は、ここで組み立てる。
export function createRoundRecords({
  database,
  content,
  ...deps
}: Omit<RoundRecordsDeps, "storage" | "sender" | "fetcher"> & {
  database: RoundWriteDatabase & RoundReadDatabase;
  content: ContentFetcher;
}): RoundRecords {
  return createRecordsOwner({
    ...deps,
    storage: createRecordStorage(),
    sender: createRoundSender(database),
    fetcher: createRoundFetcher({ content, database }),
  });
}
