#!/usr/bin/env node
// Sets up local dev environment files (see CONTRIBUTING.md "Setup").
// Safe to re-run — existing files are left untouched. Useful after a fresh
// clone or a new git worktree, where these gitignored files aren't present
// yet. A linked git worktree also gets its own local Supabase stack.
import { execSync } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  isLinkedWorktree,
  MANAGED_KEYS,
  readEnvFile,
} from "../apps/web/scripts/local-stack.mjs";

const rootDir = path.join(import.meta.dirname, "..");

function ensureRootEnv() {
  const target = path.join(rootDir, ".env");
  if (existsSync(target)) {
    console.log(".env already exists, skipping.");
    return;
  }
  const template = readFileSync(path.join(rootDir, ".env.example"), "utf-8");
  writeFileSync(target, template);
  console.log("Wrote .env");
}

// Writes a project id and random ports unless all of them are already set.
function ensureDedicatedStackEnv() {
  const target = path.join(rootDir, ".env");
  const env = readEnvFile(target);
  if (MANAGED_KEYS.every((key) => env[key])) return;

  const apiPort = 55000 + 10 * randomInt(1000);
  const appPort = apiPort + 4;

  const name = path
    .basename(rootDir)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .slice(0, 28);
  const hash = createHash("sha256").update(rootDir).digest("hex").slice(0, 6);
  const values = {
    SUPABASE_PROJECT_ID: `aims-${name}-${hash}`,
    // 3000 is `pnpm preview` for manual checks.
    SUPABASE_AUTH_ADDITIONAL_REDIRECT_URLS: `http://localhost:3000/**,http://localhost:${appPort}/**`,
    SUPABASE_API_PORT: apiPort,
    SUPABASE_DB_PORT: apiPort + 1,
    SUPABASE_STUDIO_PORT: apiPort + 2,
    SUPABASE_LOCAL_SMTP_PORT: apiPort + 3,
    E2E_APP_PORT: appPort,
  };

  const kept = readFileSync(target, "utf-8")
    .split("\n")
    .filter((line) => !MANAGED_KEYS.includes(line.split("=")[0]))
    .join("\n")
    .trimEnd();
  const added = MANAGED_KEYS.map((key) => `${key}=${values[key]}`).join("\n");
  writeFileSync(target, `${kept}\n${added}\n`);
  console.log("Wrote the dedicated stack to .env");
}

function ensureWebEnvLocal() {
  const target = path.join(rootDir, "apps/web/.env.local");
  if (existsSync(target)) {
    console.log("apps/web/.env.local already exists, skipping.");
    return;
  }

  // `supabase start` must run after `.env` is written above: config.toml's
  // env(TURNSTILE_SECRET_KEY) substitution is only picked up when the
  // container is (re)created. Safe to call even if already running.
  execSync("pnpm exec supabase start", { cwd: rootDir, stdio: "inherit" });

  const status = JSON.parse(
    execSync("pnpm exec supabase status -o json", {
      cwd: rootDir,
      encoding: "utf-8",
    }),
  );

  const template = readFileSync(
    path.join(rootDir, "apps/web/.env.example"),
    "utf-8",
  );
  const filled = template
    .replace(
      /NEXT_PUBLIC_SUPABASE_URL=".*"/,
      `NEXT_PUBLIC_SUPABASE_URL="${status.API_URL}"`,
    )
    .replace(
      /NEXT_PUBLIC_SUPABASE_ANON_KEY=".*"/,
      `NEXT_PUBLIC_SUPABASE_ANON_KEY="${status.PUBLISHABLE_KEY}"`,
    )
    .replace(
      /SUPABASE_SECRET_KEY=".*"/,
      `SUPABASE_SECRET_KEY="${status.SECRET_KEY}"`,
    );

  writeFileSync(target, filled);
  console.log("Wrote apps/web/.env.local");
}

ensureRootEnv();
if (isLinkedWorktree(rootDir)) ensureDedicatedStackEnv();
ensureWebEnvLocal();
