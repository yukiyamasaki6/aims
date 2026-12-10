// サインインの状態の読み取り(SignedInReader)の偽物。
import { vi } from "vitest";
import type { SessionReading, SignedInReader } from "./content-fetcher";

type ReadOptions = Parameters<SignedInReader["readSession"]>[0];

// 読み取りの値か、その値を返す関数(待ち続ける、投げる、といった挙動を作る)。
export type FakeSessionReading =
  | SessionReading
  | ((options?: ReadOptions) => Promise<SessionReading>);

const AUTHENTICATED: SessionReading = {
  status: "authenticated",
  userId: "user-1",
};

// 呼ばれるたびに、渡した読み取りを順に返し、尽きたら最後を繰り返す読み手。
// 空なら、常に認証済み(user-1)。`readSession`は呼び出し引数を観測できる。
export function createFakeSignedInReader(
  readings: readonly FakeSessionReading[] = [],
) {
  const sequence = readings.length > 0 ? readings : [AUTHENTICATED];
  let index = 0;
  const readSession = vi.fn(async (options?: ReadOptions) => {
    const next = sequence[Math.min(index, sequence.length - 1)];
    index += 1;
    return typeof next === "function" ? next(options) : next;
  });
  return {
    sessionReader: { readSession } satisfies SignedInReader,
    readSession,
  };
}
