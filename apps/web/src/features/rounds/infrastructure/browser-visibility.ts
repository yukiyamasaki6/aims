import type { Visibility } from "../application/round-sync";

export function createBrowserVisibility(): Visibility {
  return {
    onVisible(listener) {
      const handle = () => {
        if (document.visibilityState === "visible") listener();
      };
      document.addEventListener("visibilitychange", handle);
    },
  };
}
