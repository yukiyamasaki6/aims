// 合図の約束の、ブラウザでの実装。どれも、生成の時点では実行環境に触れず、呼ばれたときに初めて触れる(事前描画で生成しても壊れない)。
import type { Clock, Connectivity, UniqueIds, Visibility } from "./signals";

export function createBrowserClock(): Clock {
  return {
    now: () => Date.now(),
    // getTimezoneOffsetは西が正のため符号を反転する(0 - xで-0を避ける)。
    utcOffsetMinutes: () => 0 - new Date().getTimezoneOffset(),
    after: (ms, run) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  };
}

// navigator.onLineは実際の通信可否を保証しない。falseのときだけオフラインと確定する。
export function createBrowserConnectivity(): Connectivity {
  return {
    isOffline: () => navigator.onLine === false,
    onOnline(listener) {
      window.addEventListener("online", listener);
      return () => window.removeEventListener("online", listener);
    },
  };
}

export function createBrowserVisibility(): Visibility {
  return {
    onVisible(listener) {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") listener();
      });
    },
  };
}

// 新しいIDを、実行環境の乱数のUUIDで払い出す。
export function createBrowserUniqueIds(): UniqueIds {
  return {
    next: () => crypto.randomUUID(),
  };
}
