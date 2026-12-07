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
  // サーバーが確定した対象のrevision。送信の成功（重複の再送を含む）で1度だけ付く。付いていることが確定の印で、値は比べない。
  ackedRevision?: number;
  // 項目に分ける操作で、効いた項目。未定義は全項目が効いたものとして扱う。
  ackedFields?: string[];
  operation: Op;
};

type NewOpLogEntry<Op extends OpBase> = Omit<
  OpLogEntry<Op>,
  "seq" | "ackedRevision" | "ackedFields"
>;

// ベースと操作の列の組。ベース(取得して得た、列の対象の状態)は取得されていなければundefined。
// サーバーに無い(削除された)ことの印(null)は保存しないため、組のベースはnullにならない。
export type StreamGroup<Op extends OpBase, Base> = {
  base: Base | undefined;
  entries: OpLogEntry<Op>[];
};

// 保持の判定が使う、列の1件の項目。
type StreamEntry<Op extends OpBase> = Pick<
  OpLogEntry<Op>,
  "operation" | "ackedRevision" | "ackedFields"
>;

// 列の対象ごとに決まる規則。保存の中で、組を保持するかを決めるために使う。
export type StreamRules<Op extends OpBase, Base> = {
  // ベースに、残る操作を重ねた状態を端末に保持するか。操作が残るときは真を返す(保持しない組は丸ごと消すため)。
  keeps: (base: Base, entries: StreamEntry<Op>[]) => boolean;
};

export type OpLogStore<Op extends OpBase, Base> = {
  // 呼び出された順に保存し、採番された`seq`を返す。
  // `base`(記録のベース)がnullでなく、その列のベースの行が保存に無いときだけ、同じトランザクションでベースを保存する。保存済みのベースは、別のタブが保存したより新しいものかもしれないため、上書きしない。
  append: (entry: NewOpLogEntry<Op>, base?: Base | null) => Promise<number>;
  // 現在のユーザーの全ての列の組を`streamId`ごとに、1つの時点の保存から返す。
  // 組はベースか操作を持つ列だけ。他ユーザーのものは保存したまま読まない。
  loadAll: (
    userId: string | null,
  ) => Promise<Map<string, StreamGroup<Op, Base>>>;
  // 取得したベースを、1つのトランザクションで反映する。ベースの新旧は比べず、届いた順に置き換える。
  // `covered`(取得を始める前に確定していた操作のイベントID)にある操作を消す。保存の中で確定の印が付いていなくても消す。
  // `base`がnull(サーバーに無い)のときは、ベースの行を消し、残る操作は残す。印は保存しない。
  // そうでなければ、保持の規則に当たればベースを保存し、当たらなければ組を丸ごと消す(`keeps`は操作が残れば真を返すため、残る操作は消えない)。
  commit: (
    streamId: string,
    userId: string,
    base: Base | null,
    covered: readonly string[],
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
