// 本人のユーザー名の読み込みと変更。正本はusersの本人の行で、端末にも写しを持ち、画面は端末の値を先に使う。
import { type ContentFetcher, whenOnlineOf } from "@/action";
import {
  type DatabaseGateway,
  type DbSchemaOf,
  failureOfResponses,
} from "@/server";
import type { Connectivity } from "@/signals";

export type ProfileDatabase = Pick<
  DatabaseGateway<DbSchemaOf<"profile">>,
  "select" | "update"
>;

// ユーザー名の端末の写し。入口が、アカウントの概要の記録に結んで渡す。
// read: 名前。決めていなければnull、まだ確かめていなければundefined。
export type UserNameStore = {
  read(): string | null | undefined;
  // 利用者`userId`の名前を書く。端末の記録の利用者が違えば書かない。
  write(userId: string, name: string | null): void;
  subscribe(listener: () => void): () => void;
};

export type Profile = ReturnType<typeof createProfile>;

export function createProfile(deps: {
  database: ProfileDatabase;
  content: ContentFetcher;
  connectivity: Connectivity;
  store: UserNameStore;
  // 名前の変更を試みた後に呼ぶ(結果が分からないときもあるため、結果の種類によらない)。
  onChanged: () => void;
}) {
  const { database, content, store } = deps;
  // 名前を変えた回数。読み込みの間に変えていたら、古い読み込みの結果で写しを戻さない。
  let changes = 0;
  const loadUserName = () =>
    content.fetchContent(async ({ userId }) => {
      const response = await database.select({
        table: "users",
        columns: "name",
        filters: [{ op: "eq", column: "id", value: userId }],
        single: "maybe",
      });
      return (
        failureOfResponses([response]) ?? {
          status: "ok",
          data: (response.data as { name: string | null } | null)?.name ?? null,
        }
      );
    });
  return {
    whenOnline: whenOnlineOf(deps.connectivity),
    userName: store,
    // 自分のユーザー名を読み、読めたら端末の写しを最新にする。決めていなければnull。
    async refresh() {
      const started = changes;
      const result = await loadUserName();
      if (result.status === "ok" && started === changes)
        store.write(result.userId, result.data);
      return result;
    },
    // 保存に成功したら、端末の写しを更新する。
    async changeUserName(name: string) {
      const result = await content.fetchContent(async ({ userId }) => {
        const response = await database.update({
          table: "users",
          values: { name },
          filters: [{ op: "eq", column: "id", value: userId }],
        });
        return failureOfResponses([response]) ?? { status: "ok", data: null };
      });
      if (result.status === "ok") {
        changes += 1;
        store.write(result.userId, name);
      }
      deps.onChanged();
      return result;
    },
  };
}
