import type { SwHost, SwRegistration } from "../application/update-activation";

function registrationOf(
  registration: ServiceWorkerRegistration,
): SwRegistration {
  return {
    get waiting() {
      return registration.waiting !== null;
    },
    skipWaiting: () =>
      registration.waiting?.postMessage({ type: "SKIP_WAITING" }),
    update: async () => {
      await registration.update();
    },
  };
}

// ブラウザのService Workerの提供元。scriptUrl: 登録するService Workerのスクリプトの配信先。
export function createBrowserServiceWorker(scriptUrl: string): SwHost {
  return {
    async register() {
      return registrationOf(await navigator.serviceWorker.register(scriptUrl));
    },
    onControllerChange(listener) {
      const container = navigator.serviceWorker;
      container.addEventListener("controllerchange", listener);
      return () => container.removeEventListener("controllerchange", listener);
    },
  };
}
