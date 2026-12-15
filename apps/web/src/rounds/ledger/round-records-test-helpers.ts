// 端末の記録の所有者の、時系列のテストの準備。保存は実物(`fake-indexeddb`の上の`createRecordStorage`)を使い、
// 送信、写しの取得、セッション、合図、的の一覧を偽物にする。偽物の応答は、テストが届ける時点を決める。
import { vi } from "vitest";
import type { ContentResult, SessionReading, SignedInReader } from "@/action";
import {
  createFakeConnectivity,
  createFakeUniqueIds,
  createFakeVisibility,
  createManualClock,
} from "@/signals/signals-test-helpers";
import type { RoundStatus, Shot, TargetFaceOption } from "../rules";
import { seedTargetFaces } from "../rules/target-face-test-helpers";
import {
  createRecordStorage,
  type RecordStorage,
} from "./browser-record-storage";
import type { OutboxItem, RecordSendResult, ServerRound } from "./core";
import type { RoundFetcher } from "./round-fetcher";
import { createRecordsOwner, type TargetFaceSource } from "./round-records";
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
  return {
    log,
    waiting,
    handle(request: Request): Promise<Response> {
      log.push(request);
      const answer = auto;
      if (answer) return Promise.resolve(answer(request));
      return new Promise((resolve) => {
        waiting.push({ request, respond: resolve });
      });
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
    waiting: () => queue.waiting.length,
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
    const { name, roundDate, format, bowType, status } = operation.changes;
    appliedFields = Object.entries({
      name,
      date: roundDate,
      format,
      bow_type: bowType,
      status,
    })
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
  }
  if (operation.type === "distance.updated") {
    const { distance, isMarked, config } = operation.changes;
    appliedFields = Object.entries({ distance, is_marked: isMarked, config })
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

// サーバーから取得したラウンドの行。距離は1つ(的は`faceId`)で、矢は`shots`。`owners`を省くと`USER`だけが所有者である。
export function serverRound(
  overrides: {
    id?: string;
    name?: string;
    status?: RoundStatus;
    owners?: string[];
    faceId?: string;
    shots?: ServerShot[];
  } = {},
): ServerRound {
  const distanceId = "d-server";
  return {
    id: overrides.id ?? "round-server",
    name: overrides.name ?? "サーバーの名前",
    date: "2026-12-01",
    format: "outdoor",
    bow_type: "recurve",
    status: overrides.status ?? "in_progress",
    owners: (overrides.owners ?? [USER]).map((userId, index) => ({
      user_id: userId,
      shooter_number: index + 1,
      created_at: `2026-12-01T00:00:0${index}Z`,
      users: { name: null },
    })),
    invite: null,
    distances: [
      {
        id: distanceId,
        position_key: "a",
        distance: 70,
        total_ends: 6,
        arrows_per_end: 6,
        target_face_id:
          overrides.faceId ?? "a1000000-0000-0000-0000-000000000001",
        is_marked: true,
        shots: (overrides.shots ?? []).map((shot) => ({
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
  const fetch = vi.fn(async () => ({ status: "offline" as const }));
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
    write(faces: TargetFaceOption[]) {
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

// IndexedDBの処理と、待っている非同期の処理を進める。
export async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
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
  const clock = createManualClock(0);
  const connectivity = createFakeConnectivity(options.offline ?? false);
  const visibility = createFakeVisibility();
  const unique = createFakeUniqueIds({
    prefix: options.idPrefix ?? "id",
    uuidShaped: options.uuidShapedIds,
  });
  const faces = createFakeTargetFaces(
    options.faces === undefined ? seedTargetFaces() : options.faces,
  );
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
  });
  return {
    records,
    storage,
    send,
    fetch,
    session,
    clock,
    connectivity,
    visibility,
    unique,
    faces,
  };
}
