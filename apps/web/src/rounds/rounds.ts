// ラウンドの記録の能力の生成。子(的とプリセットの写し、記録の持ち主、所有者の操作)を組み立て、子の間をつなぐ。
// 子の間の結線(的の一覧を記録の持ち主へ渡す、記録の持ち主を所有者の操作へ渡す)と、変更の受け付けの数と、端末の記録の消去の登録は、ここだけで行い、入口へ出さない。
import {
  type ContentFetcher,
  type FetchResult,
  type SignedInReader,
  whenOnlineOf,
} from "@/action";
import { inviteCodeOf } from "@/invitation";
import { ROUNDS_JOIN_PATH } from "@/routes";
import type { DatabaseGateway, DbSchemaOf } from "@/server";
import type { IdentityReader } from "@/session";
import type { PageNavigation, Preparation } from "@/shell";
import type { Clock, Connectivity, UniqueIds, Visibility } from "@/signals";
import type { DeviceStorage } from "@/storage";
import { createRoundRecords, type RoundRecords } from "./ledger";
import {
  createMembership,
  type Membership,
  prepareRoundJoin,
} from "./membership";
import { createReference, type Reference } from "./reference";
import type { TargetFaceOption } from "./rules";
import { prepareRound, roundIdOfPath, type ScorecardDeps } from "./scorecard";
import { createBrowserSheetReading, type SheetReading } from "./sheet-reading";
import { createRoundStart, type RoundStart } from "./start";

// 入口が渡す依存。土台の実装。
export type RoundsDeps = {
  // 的とプリセットの写し(`localStorage`)の取っ手と、端末の記録(IndexedDB)の消去の登録。
  storage: Pick<DeviceStorage, "local" | "onEraseUser">;
  // 端末の識別(写しの名前の利用者)。
  identity: IdentityReader;
  // 通信が要る取得と操作の手続き。
  content: ContentFetcher;
  // `createDatabase<"rounds">()`の接続。
  database: DatabaseGateway<DbSchemaOf<"rounds">>;
  // 記録を送る前のサインインの確かめ。
  sessionReader: SignedInReader;
  connectivity: Connectivity;
  visibility: Visibility;
  clock: Clock;
  ids: UniqueIds;
  // 画面の移動(開始の後に詳細の画面へ移る。詳細の完了・削除・外れた後に一覧へ移る)。
  pageNavigation: Pick<
    PageNavigation,
    "go" | "replace" | "rewrite" | "arrival" | "watch" | "wait"
  >;
};

// 入口と履歴が読む、ラウンドの記録の能力の生成物。
export type Rounds = {
  // サインイン済みの文書の起動時に、端末の識別情報の利用者で、端末の記録の持ち主を始める。1度だけ呼ぶ。
  start(userId: string): void;
  // 画面を描く前に要る内容の準備を始める。ラウンドの準備が要らない経路はnull。
  prepare(url: URL): Preparation | null;
  // 端末の記録の利用者(セッションの「記録の利用者か」の確かめへ渡す)。始める前はnull。
  user(): string | null;
  // 呼んだ時点までの変更の保存の完了を待つ(版の切替の前に待つ)。
  settled(): Promise<void>;
  // 保存の形式が新しい版に替わった(別のタブで保存の形を上げる版が開いた)。
  onOutdated(listener: () => void): void;
  // このタブの変更をサーバーが受け付けた数(記録の送信の成功、オフライン以外の結果になった外れる・招待コードでの参加、結果が出たチームの操作)。0から始まり、減らない。
  // 履歴が、一覧を読み始めた後に受け付けがあったかを確かめる。`watch`は増えるたびに1回知らせ、返す関数で購読をやめる。
  accepted: {
    count(): number;
    watch(listener: () => void): () => void;
  };
  // 記録の出口の外の変更(チームの操作)を、受け付けとして数える。
  notifyAccepted(): void;
  // 的の一覧を取得し、端末の写しを書き換える。履歴のCSVの出力が、出力の時点の的を読む。
  fetchTargetFaces(): Promise<FetchResult<TargetFaceOption[]>>;
};

// 子の生成物。ラウンドの画面の文脈(`RoundsProvider`)だけが読み、入口と履歴へは出さない。
type RoundsParts = {
  records: RoundRecords;
  reference: Reference;
  membership: Membership;
  roundStart: RoundStart;
  sheetReading: SheetReading;
  scorecard: ScorecardDeps;
};

const partsOfRounds = new WeakMap<Rounds, RoundsParts>();

export function partsOf(rounds: Rounds): RoundsParts {
  const parts = partsOfRounds.get(rounds);
  if (!parts) throw new Error("createRounds で作った値ではありません。");
  return parts;
}

// 生成は副作用を持たない(端末の記録の読み込み、送信、取得のきっかけは`start`で始まる)。消去の関数の登録だけを行う。
export function createRounds(deps: RoundsDeps): Rounds {
  const { storage, content, database, connectivity } = deps;
  const reference = createReference({
    storage,
    identity: deps.identity,
    content,
    database,
    connectivity,
  });
  let acceptedCount = 0;
  const acceptedListeners = new Set<() => void>();
  const onAccepted = () => {
    acceptedCount += 1;
    for (const listener of [...acceptedListeners]) listener();
  };
  const records = createRoundRecords({
    database,
    content,
    sessionReader: deps.sessionReader,
    connectivity,
    visibility: deps.visibility,
    clock: deps.clock,
    ids: deps.ids,
    targetFaces: reference.targetFaces,
    onAccepted,
  });
  // 退会では、端末の記録を、保存とメモリの両方から消す。
  storage.onEraseUser("aims-sync", records.eraseUser);
  const membership = createMembership({
    records,
    content,
    database,
    connectivity,
    onAccepted,
  });
  const rounds: Rounds = {
    start: records.start,
    prepare(url) {
      if (url.pathname === ROUNDS_JOIN_PATH)
        return prepareRoundJoin(inviteCodeOf(url.searchParams), membership);
      const roundId = roundIdOfPath(url.pathname);
      if (roundId === null) return null;
      return prepareRound(roundId, {
        records,
        fetchTargetFaces: reference.targetFaces.fetch,
      });
    },
    user: records.user,
    settled: records.settled,
    onOutdated: records.onOutdated,
    notifyAccepted: onAccepted,
    accepted: {
      count: () => acceptedCount,
      watch(listener) {
        acceptedListeners.add(listener);
        return () => {
          acceptedListeners.delete(listener);
        };
      },
    },
    fetchTargetFaces: reference.targetFaces.fetch,
  };
  const roundStart = createRoundStart({
    records,
    clock: deps.clock,
    pageNavigation: deps.pageNavigation,
  });
  const scorecard: ScorecardDeps = {
    navigation: deps.pageNavigation,
    whenOnline: whenOnlineOf(connectivity),
  };
  const sheetReading = createBrowserSheetReading({
    storage,
    identity: deps.identity,
  });
  partsOfRounds.set(rounds, {
    records,
    reference,
    membership,
    roundStart,
    sheetReading,
    scorecard,
  });
  return rounds;
}
