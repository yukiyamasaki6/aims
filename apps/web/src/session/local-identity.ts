// 端末の識別情報(この端末に最後にサインインした利用者)と、アカウントの概要の記録。どちらも端末の小さな保存に置き、持ち主はこの単位である。
// 保存先が使えない環境は想定しない(取っ手の読み書きは、そのとき投げる)。
import {
  type DeviceStorage,
  type ValueShapeHistory,
  versionedValueOf,
} from "@/storage";
import type { AccountSummary } from "./account-summary";
import type { SignInChanges } from "./auth-operations";

// 端末の識別情報の読み出し。この端末に最後にサインインした利用者(いなければnull)を返す。
// オフライン中はサーバーに問い合わせられないため、認証サービスのセッション(JWT)の有効期限とは無関係に保持する。
// オフライン中にアクセストークンが失効しても、それだけで自分の端末の記録(未送信の入力など)にアクセスできなくなってはならない。
// 認証の手続きは使わず、ほかの単位(ラウンドの参照、記録の開始、履歴の条件)が入口から受け取って使う。
export type IdentityReader = {
  read(): string | null;
};

// 端末の識別情報の書き込み。nullは消す。
export type IdentityWriter = {
  write(userId: string | null): void;
};

// 端末のアカウントの概要の記録。サインインの通知で書き(`start`)、Googleの行の手続きが読み直して更新する。設定はサインインの後にしか開けないため、設定を開いた時点で記録はある。
// アクセストークンが切れたオフラインでは、セッションから概要(メールアドレス、Googleの手段)を読めないため、記録から表示する。
// read: 記録の利用者が端末の識別情報の利用者と違うとき、または記録が無い・読めないときはnull。記録を書くのはこの記録の書き込みだけで、項目ごとの形は検査しない。
// write: 概要にユーザー名の項目が無いとき、同じ利用者の記録にあるユーザー名を引き継ぐ(サインインの通知などの書き直しで名前を消さない)。
// 記録が変わらない間は同じ値を返す(画面が購読の値として比べるため)。
// subscribe: 記録の変更を受ける(この文書の中の書き込みと消去)。解除する関数を返す。
export type AccountSummaryStore = {
  read(): AccountSummary | null;
  write(summary: AccountSummary): void;
  clear(): void;
  subscribe(listener: () => void): () => void;
};

// 端末の識別情報の保存の名前。
const LOCAL_USER_NAME = "aims:local-user-id";

// 端末の識別情報の形の版の規則の表。版1は利用者IDの生の文字列である。形を変えたら段を足す。
const LOCAL_USER_HISTORY: ValueShapeHistory<string> = {
  floor: 1,
  steps: [],
  readFirst: (raw) => raw,
  writeFirst: (userId) => String(userId),
};

// アカウントの概要の形の版の規則の表。版1は概要のJSONである。形を変えたら段を足す。
const SUMMARY_HISTORY: ValueShapeHistory<AccountSummary> = {
  floor: 1,
  steps: [],
  readFirst: (raw) => JSON.parse(raw),
  writeFirst: (summary) => JSON.stringify(summary),
};

// 端末にサインインしていた利用者がいる(識別情報がある)ことを表す、<html>の属性。描く前の判定(入口)が、見せてよい画面を決めるのに使う。
// 識別情報はサインインの通知で書き、サインアウトの通知で消えるので、オフラインでアクセストークンが切れても残る。
export const SIGNED_IN_ATTRIBUTE = "data-signed-in";

// 文書を読み込んだとき、最初の描画より前に、識別情報の有無を<html>の属性に写すスクリプト。ルートレイアウトが<head>に置く。
// 文書の最初の描画は、どのスクリプトより先に起きうるため、ここだけは取っ手を使わずに保存を読む。
export const SIGNED_IN_MARK_SCRIPT = `if(localStorage.getItem(${JSON.stringify(LOCAL_USER_NAME)})!==null)document.documentElement.setAttribute(${JSON.stringify(SIGNED_IN_ATTRIBUTE)},"")`;

export type LocalIdentity = IdentityReader &
  IdentityWriter & {
    // 認証状態の変化に追従して、端末の識別情報とアカウントの概要を記録する。解除する関数を返す。
    start(): () => void;
    summaries: AccountSummaryStore;
  };

function createSummaryStore(
  storage: Pick<DeviceStorage, "local">,
  identity: IdentityReader,
): AccountSummaryStore {
  const record = versionedValueOf<AccountSummary>(
    storage.local("aims:account-summary"),
    SUMMARY_HISTORY,
  );
  // 記録の変更を受ける購読者。入口が1つだけ作る記録の、書き込みと消去で知らせる。
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    read: () => {
      const summary = record.read();
      return summary?.userId === identity.read() ? summary : null;
    },
    write: (summary) => {
      const kept = summary.userName === undefined ? record.read() : null;
      record.write(
        kept?.userId === summary.userId && kept.userName !== undefined
          ? { ...summary, userName: kept.userName }
          : summary,
      );
      notify();
    },
    clear: () => {
      record.remove();
      notify();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function createLocalIdentity({
  storage,
  changes,
}: {
  storage: Pick<DeviceStorage, "local">;
  changes: SignInChanges;
}): LocalIdentity {
  const localUser = versionedValueOf<string>(
    storage.local(LOCAL_USER_NAME),
    LOCAL_USER_HISTORY,
  );
  const identity = {
    read: () => localUser.read(),
    write: (userId: string | null) => {
      if (userId) localUser.write(userId);
      else localUser.remove();
    },
  };
  const summaries = createSummaryStore(storage, identity);
  return {
    ...identity,
    summaries,
    start: () =>
      changes.subscribe((change) => {
        // サインインした利用者を記録し、サインアウトで消す。
        // 記録しない出来事(利用者のいない起動時、トークンの更新など)は通知されない。
        // 概要は、サインインの通知で書き換え、サインアウトで消す。
        if (change.kind === "signed-out") {
          identity.write(null);
          summaries.clear();
          return;
        }
        // 識別情報を先に書く(概要の読み出しは、識別情報の利用者との一致を確かめるため)。
        identity.write(change.userId);
        summaries.write(change.summary);
      }),
  };
}
