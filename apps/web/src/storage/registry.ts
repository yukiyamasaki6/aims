// 端末に残る保存の名前の登録表。localStorage・sessionStorage・IndexedDBに残る名前の全てを、ここに書く。
// 取っ手はこの表の名前からだけ作れ(型で止まる)、退会で消す対象はこの表から導く。端末に何が残り、退会で何が消えるかを、この表で答える。
// 各行の注釈に、値を読み書きする単位(持ち主)と、利用者の分け方(行・名前・値の利用者ID、端末で1つ、全員共通)を書く。
// 対象にしないもの：版ごとの静的な保存(利用者ごとの内容を持たず、版の切替の仕組みが消す)と、認証のセッション(SDKがlocalStorageに置き、サインアウトでSDKが消す)。

type Place = "localStorage" | "sessionStorage" | "indexedDB";

type RowBase = {
  // 名前(保存のキーかデータベースの名前)。名前に値を含む行は、名前の型を`<…>`で書く。
  key: string;
  places: readonly Place[];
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

export type SheetOriginsName = `aims:sheet-origins:${string}`;

// 写真から作ったラウンドの出所(読んだ部品の版)の名前。利用者ごとに名前が違い、別の利用者は読めない。
export function sheetOriginsName(userId: string): SheetOriginsName {
  return `aims:sheet-origins:${userId}`;
}

export const STORAGE_REGISTRY = [
  {
    // ラウンドの記録。持ち主は`rounds/ledger`で、行ごとに利用者IDを持つ。持ち主が、保存とメモリの両方から消す。
    key: "aims-sync",
    places: ["indexedDB"],
    onEraseUser: "erase",
  },
  {
    // 的とプリセットの写し。持ち主は`rounds/reference`で、名前に利用者IDを持つ。サインアウトでは消さず、退会で消す。
    key: "aims:reference:<kind>:<userId>",
    places: ["localStorage"],
    onEraseUser: "erase",
    namesOf: (userId: string) =>
      REFERENCE_KINDS.map((kind) => referenceName(kind, userId)),
  },
  {
    // 写真から作ったラウンドの出所(ラウンドのIDと、読んだ部品の版)。持ち主は`rounds/sheet-reading`で、名前に利用者IDを持つ。サインアウトでは消さず、退会で消す。
    key: "aims:sheet-origins:<userId>",
    places: ["localStorage"],
    onEraseUser: "erase",
    namesOf: (userId: string) => [sheetOriginsName(userId)],
  },
  {
    // アカウントの概要(ユーザー名を含む)。持ち主は`session`で、値に利用者IDを持つ(読むときに照合する)。サインアウトの通知でも消えるが、退会では通知を待たず消す。
    key: "aims:account-summary",
    places: ["localStorage"],
    onEraseUser: "erase",
    namesOf: () => ["aims:account-summary"],
  },
  {
    // 端末に最後にサインインした利用者。持ち主は`session`で、端末で1つ。退会では消さない(サインアウトの通知と、サインインへ移るときに消える)。
    // 描く前の判定のため、ルートレイアウトの<head>のスクリプトが、取っ手を使わずに有無を読む(`session`が渡す)。
    key: "aims:local-user-id",
    places: ["localStorage"],
    onEraseUser: "keep",
  },
  {
    // 履歴の条件。持ち主は`history`で、値に利用者IDを持つ。タブを閉じるまで残り、値の利用者が違えば使われない。
    key: "aims:history-view",
    places: ["sessionStorage"],
    onEraseUser: "keep",
  },
  {
    // 閉じたお知らせ。持ち主は`notice`で、全員共通。一時のお知らせは端末に、恒久のお知らせはタブ・PWAの利用の間だけ残す。
    // 最初の描画から正しいお知らせを出すため、ルートレイアウトの<head>のスクリプトが、取っ手を使わずに読む(`notice`が渡す)。
    key: "aims:closed-notices",
    places: ["localStorage", "sessionStorage"],
    onEraseUser: "keep",
  },
  {
    // レフトパネルの「チーム」を閉じたこと。持ち主は`teams`で、端末で1つ。サインアウトでも退会でも消さない。
    // 最初の描画から保存した開閉で見せるため、ルートレイアウトの<head>のスクリプトが、取っ手を使わずに読む(`teams`が渡す)。
    key: "aims:teams-section",
    places: ["localStorage"],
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
        : R["key"] extends `aims:sheet-origins:${string}`
          ? SheetOriginsName
          : R["key"]
      : never
    : never
  : never;

export type LocalName = NameIn<"localStorage">;
export type SessionName = NameIn<"sessionStorage">;
// 持ち主が消去の関数を登録する行の名前。
export type IndexedDbName = NameIn<"indexedDB">;
