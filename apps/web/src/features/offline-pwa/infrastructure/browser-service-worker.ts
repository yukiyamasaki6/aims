import type { SwHost } from "../application/update-activation";

// ブラウザのService Workerの提供元。scriptUrl: 登録するService Workerのスクリプトの配信先。
// Service Workerを使えない環境では、registerが拒否する(asyncの中で`navigator.serviceWorker`を読むため)。
export function createBrowserServiceWorker(scriptUrl: string): SwHost {
  return {
    register: async () => navigator.serviceWorker.register(scriptUrl),
    controlled: () => navigator.serviceWorker.controller !== null,
    onControllerChange(listener) {
      navigator.serviceWorker.addEventListener("controllerchange", listener);
    },
  };
}
