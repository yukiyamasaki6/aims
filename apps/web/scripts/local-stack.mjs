// このディレクトリのDB検査とE2Eの接続先を決める。linked worktreeは、ルートの`.env`の専用の設定がなければ失敗する。
// PlaywrightはこのファイルをCommonJSに変換して読むため、`import.meta`を使わない。
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

export const MANAGED_KEYS = [
  "SUPABASE_PROJECT_ID",
  "SUPABASE_AUTH_ADDITIONAL_REDIRECT_URLS",
  "SUPABASE_API_PORT",
  "SUPABASE_DB_PORT",
  "SUPABASE_STUDIO_PORT",
  "SUPABASE_LOCAL_SMTP_PORT",
  "E2E_APP_PORT",
];

export function isLinkedWorktree(rootDir) {
  const [gitDir, commonDir] = execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"],
    { cwd: rootDir, encoding: "utf8" },
  ).split("\n");
  return gitDir !== commonDir;
}

export function readEnvFile(file) {
  return existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
}

function localStack(dbPort, mailpitPort, appPort) {
  return {
    databaseUrl: `postgresql://postgres:postgres@127.0.0.1:${dbPort}/postgres`,
    mailpitUrl: `http://127.0.0.1:${mailpitPort}`,
    appPort,
  };
}

export function resolveLocalStack(rootDir) {
  if (!isLinkedWorktree(rootDir)) return localStack(54322, 54324, 3100);

  const env = readEnvFile(path.join(rootDir, ".env"));
  if (MANAGED_KEYS.some((key) => !env[key]))
    throw new Error(
      "DBの設定がありません。pnpm setup:env を実行してください。",
    );
  return localStack(
    env.SUPABASE_DB_PORT,
    env.SUPABASE_LOCAL_SMTP_PORT,
    env.E2E_APP_PORT,
  );
}

// `node local-stack.mjs check`は検査だけを行う。
const [, script = "", command] = process.argv;
if (path.basename(script) === "local-stack.mjs" && command === "check") {
  try {
    resolveLocalStack(path.resolve(path.dirname(script), "../../.."));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
