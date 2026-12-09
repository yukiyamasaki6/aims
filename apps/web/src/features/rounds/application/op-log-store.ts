import type { RoundBaseRecord } from "../domain/round-base";
import type { SyncOperation } from "../domain/sync-events";

// ラウンドの操作の列とベースの、端末への保存。
// 保存先が使えない環境(書き込みの失敗を含む)は想定しない。失敗したときは投げ、手続きは備えを持たない。
// 書き込み(append、commit、ack、retire、erase)は、呼び出された順に行う。記録のハブは、同じラウンドの保存の順をこれに任せる。

// 端末の操作の列の要素。保存後は`confirmedFields`の書き込み以外で変わらない。
export type OpLogEntry = {
  // 列の順序。保存時にIndexedDBが採番する（時計に依存しない）。
  seq: number;
  // サーバーの冪等性キー。operation.eventIdと一致する。
  eventId: string;
  // 順序を保つ単位(列)である、ラウンドのID。
  roundId: string;
  userId: string | null;
  // 確定の印。送信の成功（重複の再送を含む）のたびに書き、後のackは前の値を上書きする。
  // 未定義は未確定、nullは全項目が効いた確定、項目の並びはその項目(RPCのキー名)だけが効いた確定。
  confirmedFields?: string[] | null;
  operation: SyncOperation;
};

type NewOpLogEntry = Omit<OpLogEntry, "seq" | "confirmedFields">;

// ベースと操作の列の組。ベース(取得して得た、ラウンドの状態)は取得されていなければundefined。
// サーバーに無い(削除された)ことの印(null)は保存しないため、組のベースはnullにならない。
export type RoundStoreGroup = {
  base: RoundBaseRecord | undefined;
  entries: OpLogEntry[];
};

export type OpLogStore = {
  // 保存し、採番された`seq`を返す。`seq`は呼び出された順に増える。
  // `base`(記録のベース)がnullでなく、そのラウンドのベースの行が保存に無いときだけ、同じトランザクションでベースを保存する。保存済みのベースは、別のタブが保存したより新しいものかもしれないため、上書きしない。
  append: (
    entry: NewOpLogEntry,
    base?: RoundBaseRecord | null,
  ) => Promise<number>;
  // 現在のユーザーの全てのラウンドの組を`roundId`ごとに、1つの時点の保存から返す。
  // 組はベースか操作を持つラウンドだけ。他ユーザーのものは保存したまま読まない。
  loadAll: (userId: string | null) => Promise<Map<string, RoundStoreGroup>>;
  // 取得したベースを、1つのトランザクションで反映する。ベースの新旧は比べず、届いた順に置き換える。
  // `covered`(取得を始める前に確定していた操作のイベントID)にある操作を消す。保存の中で確定の印が付いていなくても消す。
  // `base`がnull(サーバーに無い)のときは、ベースの行を消し、残る操作は残す。印は保存しない。
  // そうでなければ、保持の規則(`keepsRoundBase`)に当たればベースを保存し、当たらなければベースの行を消す(規則は操作が残れば真を返すため、残る操作は消えない)。
  commit: (
    roundId: string,
    userId: string,
    base: RoundBaseRecord | null,
    covered: readonly string[],
  ) => Promise<void>;
  // 確定の結果を付ける。列に無い操作には何もしない。操作は消さない。
  ack: (eventId: string, appliedFields: string[] | null) => Promise<void>;
  // 列から外す。
  retire: (eventIds: string[]) => Promise<void>;
  // 指定した利用者の操作とベースを、1つのトランザクションで全て消す。他の利用者と、利用者なし(null)の行は消さない。アカウント削除で、端末の記録を消すために使う。
  erase: (userId: string) => Promise<void>;
};
