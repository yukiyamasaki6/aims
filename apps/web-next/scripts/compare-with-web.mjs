// 積んでいる間だけの比較(段ごとの確認。切り替えで除く)。旧い側(apps/web)と新しい側を、次の4点で比べる。
// 1. 生成型：新しい側のdatabase-types.tsが、旧い側のtypes/supabase.tsと同じ内容である
// 2. 文言の一覧：新しい側の全てのキーが旧い側にあり、文が同じである(例外のキーを除く)。旧い側にだけあるキーの数を示す
// 3. 枠の一覧：両方のビルドのService Workerのプリキャッシュの、ハッシュを含まない項目(画面の枠と静的なファイル)が同じである
// 4. 書き換え：両方のビルドのroutes-manifest.jsonの書き換えが同じである
// 5. 経路ごとの束の大きさ：各経路のプリレンダーしたHTMLが読む/_next/static/のスクリプトの合計(生とgzip)を、両方について示す(記録で、合否を決めない)
// 3〜5は、両方をビルドした後に走らせる(`pnpm --filter web build`、`pnpm --filter web-next build`)。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const nextDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDir = path.join(nextDir, "..", "web");
// 引数を受ける書式に変わる、ただ1つのキー(設計の4.1節)。
const CHANGED_KEYS = new Set(["rounds.presetSaveFailure.nameTooLong"]);

const problems = [];
const report = (message) => problems.push(message);

async function loadMessages(entry, tsconfig) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "compare-messages-"));
  const outfile = path.join(outDir, "messages.mjs");
  try {
    await build({
      entryPoints: [entry],
      bundle: true,
      format: "esm",
      platform: "node",
      outfile,
      tsconfig,
      external: ["next-intl"],
      logLevel: "silent",
    });
    return await import(pathToFileURL(outfile).href);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "string"
      ? [[`${prefix}${key}`, value]]
      : leaves(value, `${prefix}${key}.`),
  );
}

function compareTypes() {
  const oldTypes = fs.readFileSync(
    path.join(webDir, "src/types/supabase.ts"),
    "utf8",
  );
  const newTypes = fs.readFileSync(
    path.join(nextDir, "src/database-types.ts"),
    "utf8",
  );
  if (oldTypes !== newTypes) report("生成型が旧い側と違う");
}

async function compareMessages() {
  const oldModule = await loadMessages(
    path.join(webDir, "src/i18n/messages.ts"),
    path.join(webDir, "tsconfig.json"),
  );
  const newModule = await loadMessages(
    path.join(nextDir, "src/messages/index.ts"),
    path.join(nextDir, "tsconfig.json"),
  );
  const oldLeaves = new Map(leaves(oldModule.intlConfig.messages));
  const newLeaves = leaves(newModule.messages);
  for (const [key, text] of newLeaves) {
    if (CHANGED_KEYS.has(key)) continue;
    if (!oldLeaves.has(key)) report(`文言のキーが旧い側に無い: ${key}`);
    else if (oldLeaves.get(key) !== text)
      report(`文言の文が旧い側と違う: ${key}`);
  }
  const added = new Set(newLeaves.map(([key]) => key));
  const remaining = [...oldLeaves.keys()].filter((key) => !added.has(key));
  return { added: added.size, remaining: remaining.length };
}

// Service Workerの本文から、プリキャッシュの項目のURLのうち、ハッシュを含む資産(/_next/)を除いたもの。
function precachedPages(appDir) {
  const text = fs.readFileSync(path.join(appDir, "public/sw.js"), "utf8");
  const urls = [...text.matchAll(/url:"([^"]+)"/g)].map((match) => match[1]);
  return urls.filter((url) => !url.startsWith("/_next/")).sort();
}

function rewritesOf(appDir) {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(appDir, ".next/routes-manifest.json"), "utf8"),
  );
  return manifest.rewrites;
}

function compareBuilds() {
  const oldPages = precachedPages(webDir);
  const newPages = precachedPages(nextDir);
  if (JSON.stringify(oldPages) !== JSON.stringify(newPages)) {
    report(
      `プリキャッシュの枠と静的なファイルが違う: 旧 ${oldPages.join(", ")} / 新 ${newPages.join(", ")}`,
    );
  }
  if (
    JSON.stringify(rewritesOf(webDir)) !== JSON.stringify(rewritesOf(nextDir))
  ) {
    report("routes-manifest.jsonの書き換えが違う");
  }
  return oldPages;
}

// 経路の表の行のHTML(.next/server/app/<経路>.html。根はindex.html)。
const ROUTE_HTML = [
  ["/", "index.html"],
  ["/signin", "signin.html"],
  ["/rounds", "rounds.html"],
  ["/rounds/history", "rounds/history.html"],
  ["/rounds/new", "rounds/new.html"],
  ["/rounds/_", "rounds/_.html"],
  ["/teams", "teams.html"],
  ["/teams/new", "teams/new.html"],
  ["/teams/_", "teams/_.html"],
];

function bundleOf(appDir, htmlName) {
  const html = fs.readFileSync(
    path.join(appDir, ".next/server/app", htmlName),
    "utf8",
  );
  const scripts = new Set(html.match(/\/_next\/static\/[^"']+\.js/g) ?? []);
  let raw = 0;
  let gzip = 0;
  for (const script of scripts) {
    const body = fs.readFileSync(
      path.join(appDir, ".next", script.slice("/_next".length)),
    );
    raw += body.length;
    gzip += gzipSync(body).length;
  }
  return `${(raw / 1024).toFixed(1)}KB(gzip ${(gzip / 1024).toFixed(1)}KB)`;
}

function printBundles() {
  console.log("経路ごとの束の大きさ(旧 / 新):");
  for (const [route, htmlName] of ROUTE_HTML) {
    console.log(
      `  ${route}: ${bundleOf(webDir, htmlName)} / ${bundleOf(nextDir, htmlName)}`,
    );
  }
}

async function main() {
  compareTypes();
  const counts = await compareMessages();
  const pages = compareBuilds();
  console.log(
    `文言のキー: 新しい側 ${counts.added}、旧い側にだけある ${counts.remaining}`,
  );
  console.log(`プリキャッシュの枠と静的なファイル: ${pages.join(", ")}`);
  printBundles();
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(`旧い側との比較に失敗しました(${problems.length}件)。`);
    process.exitCode = 1;
  }
}

await main();
