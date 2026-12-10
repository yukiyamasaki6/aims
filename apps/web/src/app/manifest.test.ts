import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROUNDS_PATH } from "@/routes";

// アプリとして端末に入れる設定(R-J9)。起動の行き先はラウンドのホームで、サインインしていなければ、主の枠のセッションの見張りがサインインの画面へ移す。
const manifest = JSON.parse(
  readFileSync(join(__dirname, "manifest.webmanifest"), "utf8"),
) as {
  start_url: string;
  display: string;
  icons: { src: string }[];
};

describe("アプリとして端末に入れる設定", () => {
  it("単独の窓で、ラウンドのホームから起動する", () => {
    expect(manifest.start_url).toBe(ROUNDS_PATH);
    expect(manifest.display).toBe("standalone");
  });

  it("アイコンのファイルが、全て配信する場所にある", () => {
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) {
      expect(existsSync(join(__dirname, "../../public", icon.src))).toBe(true);
    }
  });
});
