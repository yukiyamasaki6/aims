// 本人のユーザー名の手続き(`createProfile`)のテストの組み立て。手続きと取得の手続きは実物で、データベースの接続、サインインの状態、通信の可否、時計を偽物にする。
import { vi } from "vitest";
import { createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import type { DbResponse } from "@/server";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import {
  createProfile,
  type ProfileDatabase,
  type UserNameStore,
} from "./profile";

const ok = (data: unknown = null): DbResponse => ({
  data,
  error: null,
  status: 200,
});

// 届いて、サーバーが失敗にした応答。
export const PROFILE_FAILED: DbResponse = {
  data: null,
  error: { code: "XX000", message: "failed" },
  status: 500,
};

// ユーザー名の端末の写しの偽物。メモリに持つ。
export function createMemoryUserNameStore(
  initial: string | null | undefined = undefined,
  owner = "user-1",
): UserNameStore {
  let stored = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => stored,
    write: (userId, next) => {
      if (userId !== owner) return;
      stored = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// 利用者`user-1`の名前をメモリに持つ偽物。既定は名前を決めた利用者で、nullは未設定。
// `cached`は端末の写し。既定は端末がまだ確かめていない状態(undefined)で、画面はサーバーから読む。
export function createProfileRig(
  userName: string | null = "佐藤",
  cached: string | null | undefined = undefined,
  storeOwner = "user-1",
) {
  let name = userName;
  const store = createMemoryUserNameStore(cached, storeOwner);
  const connectivity = createFakeConnectivity();
  const select = vi.fn(async (_query: unknown) => ok({ name }));
  const update = vi.fn(async (command: { values: { name: string } }) => {
    name = command.values.name;
    return ok();
  });
  const profile = createProfile({
    database: { select, update } as unknown as ProfileDatabase,
    content: createContentFetcher({
      sessionReader: createFakeSignedInReader().sessionReader,
      connectivity,
      clock: createManualClock(),
    }),
    connectivity,
    store,
    onChanged: () => {},
  });
  // 送っている間に通信できなくなり、届かなかった応答。
  const offlineReply = async (): Promise<DbResponse> => {
    connectivity.goOffline();
    return { data: null, error: { message: "fetch failed" }, status: 0 };
  };
  return { profile, select, update, connectivity, offlineReply, store };
}
