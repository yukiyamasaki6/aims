// 招待リンクの受け渡しのブラウザの機能(BrowserInvitation)の偽物。
import { vi } from "vitest";
import type { BrowserInvitation } from "./browser-invitation";

export const FAKE_ORIGIN = "https://aims.test";

// 既定は、共有の機能があり、写しは成功する。写しの結果は`copy`の戻り値で与える。
export function createFakeBrowserInvitation(
  options: { canShare?: boolean } = {},
) {
  const share = vi.fn<BrowserInvitation["share"]>(async () => {});
  const copy = vi.fn<BrowserInvitation["copy"]>(async () => true);
  const invitation: BrowserInvitation = {
    urlOf: (path) => `${FAKE_ORIGIN}${path}`,
    canShare: () => options.canShare ?? true,
    share,
    copy,
  };
  // コードの入力と参加の後の移動。
  const navigation = {
    go: vi.fn<(path: string) => void>(),
    replace: vi.fn<(path: string) => void>(),
  };
  return { invitation, navigation, share, copy };
}
