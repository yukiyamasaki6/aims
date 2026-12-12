// 本人のユーザー名の読み込みと変更。保存先はusersの本人の行である。
import { type ContentFetcher, type FetchResult, whenOnlineOf } from "@/action";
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

export type Profile = ReturnType<typeof createProfile>;

export function createProfile(deps: {
  database: ProfileDatabase;
  content: ContentFetcher;
  connectivity: Connectivity;
}) {
  const { database, content } = deps;
  const listeners = new Set<(name: string) => void>();
  return {
    whenOnline: whenOnlineOf(deps.connectivity),
    // 自分のユーザー名。決めていなければnull。
    loadUserName: (): Promise<FetchResult<string | null>> =>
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
            data:
              (response.data as { name: string | null } | null)?.name ?? null,
          }
        );
      }),
    // 保存に成功したら、購読する画面へ知らせる。
    async changeUserName(name: string): Promise<FetchResult<null>> {
      const result = await content.fetchContent(async ({ userId }) => {
        const response = await database.update({
          table: "users",
          values: { name },
          filters: [{ op: "eq", column: "id", value: userId }],
        });
        return failureOfResponses([response]) ?? { status: "ok", data: null };
      });
      if (result.status === "ok") {
        for (const listener of [...listeners]) listener(name);
      }
      return result;
    },
    onUserNameChanged(listener: (name: string) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
