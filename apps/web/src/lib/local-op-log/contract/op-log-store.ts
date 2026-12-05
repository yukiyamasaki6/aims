// 操作の列の、端末への保存。
// 保存先が使えない環境(書き込みの失敗を含む)は想定しない。失敗したときは投げ、手続きは備えを持たない。

export type OpBase = { eventId: string };

// 端末の操作の列の要素。保存後は`ackedRevision`の付与以外で変わらない。
export type OpLogEntry<Op extends OpBase> = {
  // 列の順序。保存時にIndexedDBが採番する（時計に依存しない）。
  seq: number;
  // サーバーの冪等性キー。operation.eventIdと一致する。
  eventId: string;
  // 順序を保つ単位。ラウンド詳細画面の操作は`round:<roundId>`。
  streamId: string;
  userId: string | null;
  // サーバーが確定した対象のrevision。送信の成功（重複の再送を含む）で1度だけ付く。
  ackedRevision?: number;
  // 項目に分ける操作で、効いた項目。未定義は全項目が効いたものとして扱う。
  ackedFields?: string[];
  operation: Op;
};

type NewOpLogEntry<Op extends OpBase> = Omit<
  OpLogEntry<Op>,
  "seq" | "ackedRevision" | "ackedFields"
>;

// 取得して得た、列の対象の状態(ベース)。`base`がnullは、サーバーに無い(削除された)ことの印。
// nullの印は保存せず、ベースの行を消す。
// `startedAt`は取得の開始時刻で、古い取得の結果で新しい保存を上書きしないために使う。
// `generation`は、そのベースをサーバーから取得した時の同期の世代で、保存は付け替えない。nullは世代が置かれていないこと。
// 取得した時の世代が今の世代と違うベースは、サーバーの古い写しである。
export type StreamBase<Base> = {
  startedAt: number;
  generation: string | null;
  base: Base | null;
};

// ベースと操作の列の組。ベースは取得されていなければundefined。
export type StreamGroup<Op extends OpBase, Base> = {
  base: StreamBase<Base> | undefined;
  entries: OpLogEntry<Op>[];
};

// 反映済みと保持の判定が使う、列の1件の項目。
type StreamEntry<Op extends OpBase> = Pick<
  OpLogEntry<Op>,
  "operation" | "ackedRevision" | "ackedFields"
>;

// 列の対象ごとに決まる規則。保存の中で、ベースの反映と保持を決めるために使う。
export type StreamRules<Op extends OpBase, Base> = {
  // 確定した操作が、ベースに反映済みか。ベースがnullのときは、確定済みの操作は全て反映済み。
  reflects: (base: Base | null, entry: StreamEntry<Op>) => boolean;
  // ベースに、反映済みでない操作を重ねた状態を端末に保持するか。未送信の操作が残るときは真を返す(保持しない組は丸ごと消すため)。
  keeps: (base: Base, entries: StreamEntry<Op>[]) => boolean;
  // 取り込もうとするベースが、今のベースより古い状態か。取得の開始時刻では、同時に始まった取得のどちらが新しい状態を返すかを決められないため、サーバーが付けたrevisionで比べる。
  isOlder: (current: Base, incoming: Base) => boolean;
};

export type OpLogStore<Op extends OpBase, Base> = {
  // 呼び出された順に保存し、採番された`seq`を返す。`base`(記録のベース)の世代が今の世代と同じで、保存済みより新しく、保持の規則に当たるときは、同じトランザクションで保存する。
  append: (
    entry: NewOpLogEntry<Op>,
    base?: StreamBase<Base>,
  ) => Promise<number>;
  // 現在のユーザーの全ての列の組を`streamId`ごとに、そのユーザーの今の同期の世代とともに、1つの時点の保存から返す。
  // 組はベースか操作を持つ列だけ。他ユーザーのものは保存したまま読まない。
  loadAll: (userId: string | null) => Promise<{
    streams: Map<string, StreamGroup<Op, Base>>;
    generation: string | null;
  }>;
  // 指定した利用者の今の同期の世代を`generation`にする。違うときは、1つのトランザクションで、確定済みの操作を消し、未送信の操作とベースの行を残して書き換える。同じなら何もしない。
  adoptSyncGeneration: (
    userId: string,
    generation: string | null,
  ) => Promise<void>;
  // 取得したベースを、1つのトランザクションで反映する。今の世代と違う世代で取得した結果と、保存済みより`startedAt`が古い取得は何も変えない。
  // 保存済みのベースが今の世代のときは、それより古い状態(`isOlder`)を返した取得も何も変えない。
  // 新しければ、ベースに反映済みの操作を消し、保持の規則に当たれば保存する。
  // 当たらなければ、組を丸ごと消す(`keeps`は未送信があれば真を返すため、未送信は消えない)。
  // `base`がnull(サーバーに無い)のときは、`keeps`を呼ばず、確定済みの操作を全て消してベースの行を消す。残る操作は未送信だけで、印は保存しない。
  commit: (
    streamId: string,
    userId: string,
    fetched: StreamBase<Base>,
  ) => Promise<void>;
  // 確定の結果を1度だけ付ける。列に無い、または付いている操作には何もしない。操作は消さない。
  ack: (
    eventId: string,
    revision: number | null,
    appliedFields: string[] | null,
  ) => Promise<void>;
  // 列から外す。
  retire: (eventIds: string[]) => Promise<void>;
  // 指定した利用者の操作とベースを、1つのトランザクションで全て消す。他の利用者と、利用者なし(null)の行は消さない。アカウント削除で、端末の記録を消すために使う。
  erase: (userId: string) => Promise<void>;
};
