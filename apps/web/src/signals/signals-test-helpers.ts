// 合図の約束の偽物。テストが時刻・通信の状態・見える状態・IDを動かす。
import type { Clock, Connectivity, UniqueIds, Visibility } from "./signals";

export type ManualClock = Clock & {
  // 時刻を進め、期限が来た登録を期限の順に呼ぶ。
  advance(ms: number): void;
  // `advance`の各登録の後で、待機中の非同期処理を進める。
  advanceAsync(ms: number): Promise<void>;
  // まだ呼ばれていない、取り消されていない登録の数。
  pendingCount(): number;
};

type Timer = { at: number; run: () => void; cancelled: boolean };

async function settle() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

// `now`と`after`を、テストが進めるまで動かさない時計。時差は引数で固定する。
export function createManualClock(
  start = 0,
  utcOffsetMinutes = 0,
): ManualClock {
  let current = start;
  let timers: Timer[] = [];

  function takeDue(target: number): Timer | undefined {
    const due = timers
      .filter((timer) => !timer.cancelled && timer.at <= target)
      .sort((first, second) => first.at - second.at)[0];
    if (due) timers = timers.filter((timer) => timer !== due);
    return due;
  }

  return {
    now: () => current,
    utcOffsetMinutes: () => utcOffsetMinutes,
    after(ms, run) {
      const timer: Timer = { at: current + ms, run, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    advance(ms) {
      const target = current + ms;
      for (let due = takeDue(target); due; due = takeDue(target)) {
        current = Math.max(current, due.at);
        due.run();
      }
      current = target;
    },
    async advanceAsync(ms) {
      const target = current + ms;
      await settle();
      for (let due = takeDue(target); due; due = takeDue(target)) {
        current = Math.max(current, due.at);
        due.run();
        await settle();
      }
      current = target;
    },
    pendingCount: () => timers.filter((timer) => !timer.cancelled).length,
  };
}

export type FakeConnectivity = Connectivity & {
  // 通信の可否を替える。goOnlineは、実物のonlineイベントと同じく、オフラインから戻ったときだけ購読者へ知らせる。
  goOffline(): void;
  goOnline(): void;
  // 購読している数。
  subscribers(): { online: number };
};

// 通信の可否と、戻った通知を、テストが動かせる実装。
export function createFakeConnectivity(offline = false): FakeConnectivity {
  let isOffline = offline;
  const onlineListeners = new Set<() => void>();
  return {
    isOffline: () => isOffline,
    onOnline(listener) {
      onlineListeners.add(listener);
      return () => {
        onlineListeners.delete(listener);
      };
    },
    goOffline() {
      isOffline = true;
    },
    goOnline() {
      if (!isOffline) return;
      isOffline = false;
      for (const listener of [...onlineListeners]) listener();
    },
    subscribers: () => ({ online: onlineListeners.size }),
  };
}

export type FakeVisibility = Visibility & {
  // 画面が見える状態になったことを、購読者へ知らせる。
  becomeVisible(): void;
};

export function createFakeVisibility(): FakeVisibility {
  const listeners: (() => void)[] = [];
  return {
    onVisible(listener) {
      listeners.push(listener);
    },
    becomeVisible() {
      for (const listener of [...listeners]) listener();
    },
  };
}

// 払い出し済みのIDを観測できる、連番のID。
// next()は`<prefix>-<n>`(nは1から)を返す。`uuidShaped`なら、nを12桁にそろえたUUIDの形(`00000000-0000-4000-8000-<n>`)を返す。
export function createFakeUniqueIds(
  options: { prefix?: string; uuidShaped?: boolean } = {},
) {
  const prefix = options.prefix ?? "id";
  const issuedIds: string[] = [];
  const ids: UniqueIds = {
    next: () => {
      const serial = issuedIds.length + 1;
      const id = options.uuidShaped
        ? `00000000-0000-4000-8000-${String(serial).padStart(12, "0")}`
        : `${prefix}-${serial}`;
      issuedIds.push(id);
      return id;
    },
  };
  return { ids, issued: () => [...issuedIds] };
}
