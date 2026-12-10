import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test as setup } from "./fixtures";
import { CASE_USER_STATE_PATH } from "./helpers/auth";

// specが指定するケースの利用者の印となる認証状態のファイルを用意する。中身は使わない(各ケースのセッションは、自動のfixtureが固有の利用者で作る)。
// コードでのサインインの疎通は、account.spec.tsのサインインのケースが確かめる。
setup("ケースの利用者の印となる認証状態のファイルを用意する", () => {
  mkdirSync(dirname(CASE_USER_STATE_PATH), { recursive: true });
  writeFileSync(
    CASE_USER_STATE_PATH,
    JSON.stringify({ cookies: [], origins: [] }),
  );
});
