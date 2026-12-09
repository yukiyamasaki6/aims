import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test as setup } from "./fixtures";
import { SHARED_AUTH_STATE_PATH } from "./helpers/auth";

// 既存のspecが指定する共有の認証状態のファイルを用意する。中身は使わない(各ケースのセッションは、自動のfixtureが固有の利用者で作る)。
// コードでのサインインの疎通は、account.spec.tsのサインインのケースが確かめる。
setup("共有の認証状態のファイルを用意する", () => {
  mkdirSync(dirname(SHARED_AUTH_STATE_PATH), { recursive: true });
  writeFileSync(
    SHARED_AUTH_STATE_PATH,
    JSON.stringify({ cookies: [], origins: [] }),
  );
});
