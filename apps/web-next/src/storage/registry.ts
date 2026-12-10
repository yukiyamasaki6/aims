// 端末に残る保存の名前の登録表。localStorage・sessionStorage・IndexedDBに残る名前の全てを、ここに書く。
// 取っ手はこの表の名前からだけ作れ(型で止まる)、退会で消す対象はこの表から導く。端末に何が残り、退会で何が消えるかを、この表で答える。
// 対象にしないもの：版ごとの静的な保存(利用者ごとの内容を持たず、版の切替の仕組みが消す)と、認証のCookie(セッションの持ち主が消す)。
// 名前、値の形、置き場は、配布済みの端末が持つものなので変えない。

type Place = "localStorage" | "sessionStorage" | "indexedDB";

// 利用者の分け方。row：行の利用者ID、name：名前に利用者ID、value：値の利用者ID(読むときに照合する)、device：端末で1つ、shared：全員共通。
type UserScope = "row" | "name" | "value" | "device" | "shared";

type RowBase = {
  // 名前(保存のキーかデータベースの名前)。名前に値を含む行は、名前の型を`<…>`で書く。
  key: string;
  places: readonly Place[];
  // 値を読み書きする単位。
  owner: string;
  userScope: UserScope;
};

// 退会で消す・消さない。消す行は、IndexedDBなら持ち主が登録した関数を呼び(`onEraseUser`)、小さな値なら`namesOf`の名前を、この単位が消す。
export type StorageRow =
  | (RowBase & { onEraseUser: "keep" })
  | (RowBase & { places: readonly ["indexedDB"]; onEraseUser: "erase" })
  | (RowBase & {
      onEraseUser: "erase";
      namesOf(userId: string): readonly string[];
    });

const REFERENCE_KINDS = ["presets", "target-faces"] as const;
// 的とプリセットの写しの種類。
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];
export type ReferenceName = `aims:reference:${ReferenceKind}:${string}`;

// 的とプリセットの写しの名前。利用者ごとに名前が違い、別の利用者は読めない。
export function referenceName(
  kind: ReferenceKind,
  userId: string,
): ReferenceName {
  return `aims:reference:${kind}:${userId}`;
}

export const STORAGE_REGISTRY = [
  {
    // ラウンドの記録(版10)。持ち主が、保存とメモリの両方から消す。
    key: "aims-sync",
    places: ["indexedDB"],
    owner: "rounds/ledger",
    userScope: "row",
    onEraseUser: "erase",
  },
  {
    // 的とプリセットの写し。サインアウトでは消さず、退会で消す。
    key: "aims:reference:<kind>:<userId>",
    places: ["localStorage"],
    owner: "rounds/reference",
    userScope: "name",
    onEraseUser: "erase",
    namesOf: (userId: string) =>
      REFERENCE_KINDS.map((kind) => referenceName(kind, userId)),
  },
  {
    // アカウントの概要。退会では消さない(サインアウトの通知で消える)。
    key: "aims:account-summary",
    places: ["localStorage"],
    owner: "session",
    userScope: "value",
    onEraseUser: "keep",
  },
  {
    // 端末に最後にサインインした利用者。退会では消さない(サインアウトの通知で消える)。
    key: "aims:local-user-id",
    places: ["localStorage"],
    owner: "session",
    userScope: "device",
    onEraseUser: "keep",
  },
  {
    // 履歴の条件。タブを閉じるまで残り、値の利用者が違えば使われない。
    key: "aims:history-view",
    places: ["sessionStorage"],
    owner: "history",
    userScope: "value",
    onEraseUser: "keep",
  },
  {
    // 閉じたお知らせ。一時のお知らせは端末に、恒久のお知らせはタブ・PWAの利用の間だけ残す。
    key: "aims:closed-notices",
    places: ["localStorage", "sessionStorage"],
    owner: "content",
    userScope: "shared",
    onEraseUser: "keep",
  },
] as const satisfies readonly StorageRow[];

type Row = (typeof STORAGE_REGISTRY)[number];

// 置き場Pに残る行の名前。名前の型の行は、型に当たる名前の全てにする。
type NameIn<P extends Place> = Row extends infer R
  ? R extends Row
    ? P extends R["places"][number]
      ? R["key"] extends `aims:reference:${string}`
        ? ReferenceName
        : R["key"]
      : never
    : never
  : never;

export type LocalName = NameIn<"localStorage">;
export type SessionName = NameIn<"sessionStorage">;
// 持ち主が消去の関数を登録する行の名前。
export type IndexedDbName = NameIn<"indexedDB">;
