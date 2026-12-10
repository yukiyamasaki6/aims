// 生成型とDBの一致(段8。design.mdの6節のK-W(1))。ローカルのSupabaseから型を生成し、`db:types`と同じ整形(Biome)をして、`src/database-types.ts`と比べる。
// migrationを変えて`pnpm db:types`を忘れると、型検査は古い生成型に対して通ってしまうので、ここで止める。ローカルのSupabaseの起動の後に走らせる。
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../..");
const target = path.resolve(import.meta.dirname, "../src/database-types.ts");

const run = (args, input) =>
  execFileSync("pnpm", ["exec", ...args], {
    cwd: root,
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "inherit"],
    maxBuffer: 16 * 1024 * 1024,
  });

const generated = run(["supabase", "gen", "types", "typescript"]);
const formatted = run(
  [
    "biome",
    "check",
    "--write",
    `--stdin-file-path=${path.relative(root, target)}`,
  ],
  generated,
);

if (formatted !== readFileSync(target, "utf8")) {
  console.error(
    "src/database-types.ts does not match the local database. Run `pnpm db:types` at the repository root.",
  );
  process.exit(1);
}
console.log("database-types.ts matches the local database.");
