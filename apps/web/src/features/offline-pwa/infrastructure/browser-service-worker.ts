import type { SwHost } from "../application/update-activation";

// ブラウザのService Workerの提供元。scriptUrl: 登録するService Workerのスクリプトの配信先。
// Service Workerを使えない環境では、registerが拒否し(asyncの中で`navigator.serviceWorker`を読むため)、controlledは偽を返し、onControllerChangeは何もしない。
export function createBrowserServiceWorker(scriptUrl: string): SwHost {
  return {
    register: async () => navigator.serviceWorker.register(scriptUrl),
    controlled: () => Boolean(navigator.serviceWorker?.controller),
    onControllerChange(listener) {
      navigator.serviceWorker?.addEventListener("controllerchange", listener);
    },
  };
}
