// 端末の記録の所有者の、時系列のテストの準備。保存は実物(`fake-indexeddb`の上の`createRecordStorage`)を使い、
// 送信、写しの取得、セッション、合図、的の一覧を偽物にする。偽物の応答は、テストが届ける時点を決める。
import { vi } from "vitest";
import type {
  ContentResult,
  FetchResult,
  SessionReading,
  SignedInReader,
} from "@/action";
import {
  createFakeConnectivity,
  createFakeUniqueIds,
  createFakeVisibility,
  createManualClock,
  type ManualClock,
} from "@/signals/signals-test-helpers";
import type { RoundStatus, Shot, TargetFaceOption } from "../rules";
import { seedTargetFaces } from "../rules/target-face-test-helpers";
import {
  createRecordStorage,
  type RecordStorage,
} from "./browser-record-storage";
import type { OutboxItem, RecordSendResult, ServerRound } from "./core";
import type { RoundFetcher } from "./round-fetcher";
import {
  createRecordsOwner,
  type RoundRecords,
  type TargetFaceSource,
} from "./round-records";
import type { RoundSender, SendOutcome } from "./round-sender";

// 待っている要求と、その応答を届ける関数。
type Pending<Request, Response> = {
  request: Request;
  respond(response: Response): void;
};

// 応答をテストが届けるまで待つ、要求の列。`auto`を置くと、以後の要求にすぐ応答する。
function createRequestQueue<Request, Response>() {
  const log: Request[] = [];
  const waiting: Pending<Request, Response>[] = [];
  let auto: ((request: Request) => Response) | null = null;
  const arrivals = new Set<() => void>();
  // 要求が増えたとき、待っている条件を確かめ直す。
  const arrive = () => {
    for (const check of [...arrivals]) check();
  };
  // 条件が成り立つまで待つ。
  const until = (holds: () => boolean) =>
    new Promise<void>((resolve) => {
      const check = () => {
        if (!holds()) return;
        arrivals.delete(check);
        resolve();
      };
      arrivals.add(check);
      check();
    });
  return {
    log,
    waiting,
    handle(request: Request): Promise<Response> {
      log.push(request);
      const answer = auto;
      if (answer) {
        arrive();
        return Promise.resolve(answer(request));
      }
      return new Promise((resolve) => {
        waiting.push({ request, respond: resolve });
        arrive();
      });
    },
    // 応答を待つ要求が`count`件以上になるまで待つ。
    requested(count = 1): Promise<void> {
      return until(() => waiting.length >= count);
    },
    // 応答済みを含め、要求が`count`件以上届くまで待つ。
    arrived(count: number): Promise<void> {
      return until(() => log.length >= count);
    },
    // 待っている要求に応答する。`index`を省くと、最も古い要求に応答する。
    respond(response: Response | ((request: Request) => Response), index = 0) {
      const [next] = waiting.splice(index, 1);
      if (!next) throw new Error("待っている要求がありません。");
      next.respond(
        typeof response === "function"
          ? (response as (request: Request) => Response)(next.request)
          : response,
      );
    },
    // 以後の要求と、待っている全ての要求に、すぐ応答する。nullなら、以後は待たせる。
    setAuto(answer: ((request: Request) => Response) | null) {
      auto = answer;
      if (!answer) return;
      for (const next of waiting.splice(0)) next.respond(answer(next.request));
    },
  };
}

// 送信の偽物。要求ごとに、送った変更のイベントIDを記録する。
function createFakeSender() {
  const queue = createRequestQueue<OutboxItem[], SendOutcome>();
  const sender: RoundSender = {
    send: (entries) => queue.handle([...entries]),
  };
  return {
    sender,
    // 送った要求ごとの、変更のイベントID。
    sent: () => queue.log.map((entries) => entries.map((e) => e.eventId)),
    // 送った要求ごとの、変更。
    sentOperations: () =>
      queue.log.map((entries) => entries.map((e) => e.operation)),
    waiting: () => queue.waiting.length,
    requested: queue.requested,
    arrived: queue.arrived,
    respond: queue.respond,
    setAuto: queue.setAuto,
  };
}

// 効いた変更の結果。項目に分ける更新は、変えた全ての項目(サーバーの関数のキー名)が効いたとする。矢の記録は、サーバーと同じく点数と射手の番号を返す。
function appliedOf(entry: OutboxItem): RecordSendResult {
  const { operation } = entry;
  let appliedFields: string[] | null = null;
  if (operation.type === "shot.recorded") {
    appliedFields = ["score", "shooter_number"];
  }
  if (operation.type === "round.updated") {
    const { name, roundDate, format, bowType, status, arrowCount } =
      operation.changes;
    appliedFields = Object.entries({
      name,
      date: roundDate,
      format,
      bow_type: bowType,
      status,
      arrow_count: arrowCount,
    })
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
  }
  if (operation.type === "distance.updated") {
    const { distance, isMarked, config, mode, total } = operation.changes;
    appliedFields = Object.entries({
      distance,
      is_marked: isMarked,
      config,
      mode,
      total,
    })
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
  }
  return { applied: true, appliedFields, hasRejectedFields: false };
}

// 要求の全ての変更が効いた応答。
export function appliedAll(entries: readonly OutboxItem[]): SendOutcome {
  return { ok: true, results: entries.map(appliedOf) };
}

// 要求の変更ごとの結果を、イベントIDで指して作る応答。指さない変更は効いたとする。
export function resultsOf(
  results: Record<string, Partial<RecordSendResult>>,
): (entries: readonly OutboxItem[]) => SendOutcome {
  return (entries) => ({
    ok: true,
    results: entries.map((entry) => ({
      ...appliedOf(entry),
      ...results[entry.eventId],
    })),
  });
}

// 失敗の応答。`code`はSQLSTATEで、無ければ種類の分からない失敗。
export function failureOf(code?: string): SendOutcome {
  return { ok: false, failure: code === undefined ? {} : { code } };
}

// 写しの取得の偽物。1つのラウンドの取得と一括の取得を、別の列で待たせる。
function createFakeFetcher() {
  const single = createRequestQueue<
    string,
    ContentResult<ServerRound | null>
  >();
  const bulk = createRequestQueue<string[], ContentResult<ServerRound[]>>();
  const fetcher: RoundFetcher = {
    round: (roundId) => single.handle(roundId),
    rounds: (roundIds) => bulk.handle([...roundIds]),
  };
  return { fetcher, single, bulk };
}

// 取得の成功。`userId`は取得に使ったセッションの利用者。
export function fetched<T>(data: T, userId = USER): ContentResult<T> {
  return { status: "ok", data, userId };
}

export const USER = "user-1";
export const OTHER_USER = "user-2";

type ServerShot = Pick<
  Shot,
  "end_number" | "shot_number" | "score_str" | "score_int" | "shooter_number"
>;

// サーバーから取得したラウンドの行。通常のラウンドは、素点入力の距離が1つ(的は`faceId`)で、矢は`shots`。`owners`を省くと`USER`だけが所有者である。
export function serverRound(
  overrides: {
    id?: string;
    name?: string;
    status?: RoundStatus;
    owners?: string[];
    faceId?: string;
    shots?: ServerShot[];
    // 近射にする。射数を持ち、距離を持たない。
    blankBale?: { arrowCount: number };
  } = {},
): ServerRound {
  const distanceId = "d-server";
  const { blankBale } = overrides;
  return {
    id: overrides.id ?? "round-server",
    name: overrides.name ?? "サーバーの名前",
    date: "2026-12-01",
    format: "outdoor",
    bow_type: "recurve",
    category: "practice",
    weather: null,
    wind: null,
    mode: blankBale ? "blank_bale" : "target",
    arrow_count: blankBale ? blankBale.arrowCount : null,
    status: overrides.status ?? "in_progress",
    owners: (overrides.owners ?? [USER]).map((userId, index) => ({
      user_id: userId,
      shooter_number: index + 1,
      created_at: `2026-12-01T00:00:0${index}Z`,
      users: { name: null },
    })),
    invite: null,
    distances: blankBale
      ? []
      : [
          {
            id: distanceId,
            position_key: "a",
            distance: 70,
            total_ends: 6,
            arrows_per_end: 6,
            target_face_id:
              overrides.faceId ?? "a1000000-0000-0000-0000-000000000001",
            is_marked: true,
            mode: "shots",
            total: null,
            shots: (overrides.shots ?? []).map((shot) => ({
              x: null,
              y: null,
              ...shot,
              distance_id: distanceId,
            })),
          },
        ],
  };
}

// 的の一覧の偽物。写しを書くと、購読者へ知らせる。取得は呼ばれた回数を観測でき、写しを変えない。
function createFakeTargetFaces(initial: TargetFaceOption[] | null) {
  let saved = initial;
  const listeners = new Set<() => void>();
  const fetch = vi.fn(
    async (): Promise<FetchResult<unknown>> => ({ status: "offline" }),
  );
  const source: TargetFaceSource = {
    saved: () => saved,
    fetch,
    watch(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    source,
    fetch,
    // 的の一覧の持ち主が、写しを書いた。
    write(faces: TargetFaceOption[] | null) {
      saved = faces;
      for (const listener of [...listeners]) listener();
    },
  };
}

// サインインの状態を、テストが替えられる読み手。
function createSwitchableSession(initial: SessionReading) {
  let reading = initial;
  const sessionReader: SignedInReader = {
    readSession: async () => reading,
  };
  return {
    sessionReader,
    set(next: SessionReading) {
      reading = next;
    },
  };
}

export function signedIn(userId = USER): SessionReading {
  return { status: "authenticated", userId };
}

// 待ちを挟まずに進む処理(送信の呼出し、応答の受け入れ)と、それが積んだ保存の完了を待つ。「何も起きていない」ことを確かめる前と、保存を伴う結果を読む前に使う。
// 保存の読み出しは積んだ順に終わり、終わった時点では、それより前に始まった待ちを挟まない処理が済んでいる。続けて2回読めば、1回目の後に積まれた読み出し(一括の取得の保存の読み出しなど)の後の処理も済む。
export async function drained({
  storage,
  records,
}: {
  storage: RecordStorage;
  records: RoundRecords;
}): Promise<void> {
  const user = records.user() ?? USER;
  await storage.load(user);
  await storage.load(user);
  await records.settled();
}

// 端末の一覧の変化の通知を受け、`holds`が成り立つまで待つ(今すでに成り立っていれば、すぐ返る)。
export function whenList(
  records: RoundRecords,
  holds: () => boolean,
): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (!holds()) return;
      stop();
      resolve();
    };
    const stop = records.watchList(check);
    check();
  });
}

// ラウンドの記録の変化の通知を受け、`holds`が成り立つまで待つ(今すでに成り立っていれば、すぐ返る)。
export function whenRound(
  records: RoundRecords,
  roundId: string,
  holds: () => boolean,
): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (!holds()) return;
      stop();
      resolve();
    };
    const stop = records.watchRound(roundId, check);
    check();
  });
}

// 記録の所有者を始め、端末の記録の読み込みの完了(一覧がnullでなくなること)を待つ。
export async function startRecords(
  records: RoundRecords,
  userId = USER,
): Promise<void> {
  const loaded = new Promise<void>((resolve) => {
    const stop = records.watchList(() => {
      if (records.list() === null) return;
      stop();
      resolve();
    });
  });
  records.start(userId);
  await loaded;
}

// 時計の登録を観測できる手動の時計。`armed(delayMs, count)`は、その待機の時計が`count`回以上登録されるまで待つ。
// 送信の失敗は時計に送り直しを登録するだけで通知を出さないため、時計を進める前に、登録を条件で待つのに使う。
function createObservedClock() {
  const manual = createManualClock(0);
  const delays: number[] = [];
  const watchers = new Set<() => void>();
  const clock: ManualClock = {
    ...manual,
    after(delayMs, run) {
      delays.push(delayMs);
      for (const watcher of [...watchers]) watcher();
      return manual.after(delayMs, run);
    },
  };
  const armed = (delayMs: number, count = 1) =>
    new Promise<void>((resolve) => {
      const check = () => {
        if (delays.filter((delay) => delay === delayMs).length < count) return;
        watchers.delete(check);
        resolve();
      };
      watchers.add(check);
      check();
    });
  return { clock, armed };
}

// 所有者を、実物の保存と偽物の境界で組み立てる。的の写しは、省くと公式の的の全て。
// `storage`を渡すと、同じ端末の別のタブ(または開き直したアプリ)になる。
export function createRecordsHarness(
  options: {
    session?: SessionReading;
    offline?: boolean;
    faces?: TargetFaceOption[] | null;
    storage?: RecordStorage;
    idPrefix?: string;
    // 払い出すIDをUUIDの形にする(IDを経路から読む画面を通すとき)。
    uuidShapedIds?: boolean;
  } = {},
) {
  const storage = options.storage ?? createRecordStorage();
  const send = createFakeSender();
  const fetch = createFakeFetcher();
  const session = createSwitchableSession(options.session ?? signedIn());
  const { clock, armed } = createObservedClock();
  const connectivity = createFakeConnectivity(options.offline ?? false);
  const visibility = createFakeVisibility();
  const unique = createFakeUniqueIds({
    prefix: options.idPrefix ?? "id",
    uuidShaped: options.uuidShapedIds,
  });
  const faces = createFakeTargetFaces(
    options.faces === undefined ? seedTargetFaces() : options.faces,
  );
  // 送信の受け付けの知らせ。
  const onAccepted = vi.fn<() => void>();
  const records = createRecordsOwner({
    storage,
    sender: send.sender,
    fetcher: fetch.fetcher,
    sessionReader: session.sessionReader,
    connectivity,
    visibility,
    clock,
    ids: unique.ids,
    targetFaces: faces.source,
    onAccepted,
  });
  return {
    records,
    onAccepted,
    storage,
    send,
    fetch,
    session,
    clock,
    armed,
    connectivity,
    visibility,
    unique,
    faces,
  };
}
