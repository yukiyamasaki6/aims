// 招待リンクの受け渡しのブラウザの機能(BrowserInvitation)の偽物。
import { vi } from "vitest";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import type { BrowserInvitation } from "./browser-invitation";

export const FAKE_ORIGIN = "https://aims.test";

// 既定は、共有の機能があり、写しは成功する。写しの結果は`copy`の戻り値で与える。
// page: 画面の移動の偽物。ほかの文脈と同じものを使うときに渡す。
export function createFakeBrowserInvitation(
  options: {
    canShare?: boolean;
    page?: ReturnType<typeof createFakePageNavigation>;
  } = {},
) {
  const share = vi.fn<BrowserInvitation["share"]>(async () => {});
  const copy = vi.fn<BrowserInvitation["copy"]>(async () => true);
  const invitation: BrowserInvitation = {
    urlOf: (path) => `${FAKE_ORIGIN}${path}`,
    canShare: () => options.canShare ?? true,
    share,
    copy,
  };
  const page = options.page ?? createFakePageNavigation();
  // コードの入力と参加の後の移動。
  const { begin, go, replace } = page;
  const navigation = { ...page.pageNavigation, begin, go, replace };
  return { invitation, navigation, page, share, copy };
}
