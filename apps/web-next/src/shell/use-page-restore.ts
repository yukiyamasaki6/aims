import { useEffect } from "react";

// bfcacheからの復元(`pageshow`の`persisted`)を受ける。Googleの画面からブラウザの戻るで戻ると、移る前の状態(実行中)のまま復元されうるため、呼び出し側が実行中を解く。
export function usePageRestore(onRestore: () => void): void {
  useEffect(() => {
    const listener = (event: PageTransitionEvent) => {
      if (event.persisted) onRestore();
    };
    window.addEventListener("pageshow", listener);
    return () => window.removeEventListener("pageshow", listener);
  }, [onRestore]);
}
