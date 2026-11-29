// ファイルの保存(ダウンロード)を捕まえる補助。jsdomには保存もオブジェクトURLも無いため、ダウンロードに渡すBlobとファイル名を記録する。
import { vi } from "vitest";

// `revokedAtSave`は、保存の開始の時点でURLが解放済みだったか。`textAtSave`は、その時点の画面の文字列。
type SavedFile = {
  blob: Blob;
  name: string;
  url: string;
  revokedAtSave: boolean;
  textAtSave: string;
};

export function installDownloadCapture() {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const originalClick = HTMLAnchorElement.prototype.click;
  const blobs = new Map<string, Blob>();
  const saved: SavedFile[] = [];
  const revoked = new Set<string>();
  const createObjectUrl = vi.fn((blob: Blob) => {
    const url = `blob:test/${blobs.size + 1}`;
    blobs.set(url, blob);
    return url;
  });
  URL.createObjectURL = createObjectUrl as typeof URL.createObjectURL;
  URL.revokeObjectURL = (url) => {
    revoked.add(url);
  };
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      const url = this.getAttribute("href") ?? "";
      const blob = blobs.get(url);
      if (blob && this.hasAttribute("download")) {
        const revokedAtSave = revoked.has(url);
        const textAtSave = document.body.textContent ?? "";
        saved.push({
          blob,
          name: this.download,
          url,
          revokedAtSave,
          textAtSave,
        });
        return;
      }
      originalClick.call(this);
    });
  return {
    saved,
    isRevoked: (url: string) => revoked.has(url),
    restore() {
      click.mockRestore();
      URL.createObjectURL = originalCreate;
      // 解放を遅らせる時計が後始末の後に動いても失敗しないよう、元が無ければ何もしない関数を残す。
      URL.revokeObjectURL = originalRevoke ?? (() => {});
    },
  };
}
