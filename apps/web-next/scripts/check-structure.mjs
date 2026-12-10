// 構造の検査(`pnpm lint`の一部)。依存の地図(structure.json)を読み、src/の全てのimport(`import`、`export … from`、`import()`)を解決して、次を確かめる。
// - 単位の間の向き(M2)、子の間の向き、純粋な単位が読む先(M4)、約束の正本が読む先
// - 外部のパッケージの持ち主と、保存のグローバルの持ち主(M3、M8)
// - 既定の.ts(nonPlainTsに当たらない.ts)が、React・Next.jsと.tsxを読まないこと(M4)
// - 地図に無い置き場が無いこと、経路の表(routes.ts)がimportを持たないこと
// - tsconfig.pure.jsonのincludeとpureの一致、biome.jsonの名指しの純粋さの除外とnonPlainTsの一致
// - 旧い側(apps/web)を指すimportが無いこと(切り替えまで。テストを含む)
// 公開面(index.tsだけを読む、M1)はBiomeが確かめる。テストとテスト補助は、旧い側を指さないことだけを確かめる。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const packageDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const srcDir = path.join(packageDir, "src");
const SOURCE_FILE = /\.(ts|tsx|mts)$/;
const TEST_FILE = /(\.(test|spec)\.tsx?$|-test-helpers\.tsx?$)/;
const REACT_MODULE = /^(react|react-dom|next)(\/.*)?$/;
const RESOLVE_SUFFIXES = [
  "",
  ".ts",
  ".tsx",
  "/index.ts",
  "/index.tsx",
  ".mts",
  ".css",
];

function toSlashes(relative) {
  return relative.split(path.sep).join("/");
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

// `**`・`*`だけのglobを、src/からの相対パスに当てる正規表現にする。
function globToRegExp(glob) {
  const body = glob
    .split("**/")
    .map((part) =>
      part
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replaceAll("**", ".*")
        .replaceAll("*", "[^/]*"),
    )
    .join("(?:.*/)?");
  return new RegExp(`^${body}$`);
}

// ファイルが属する単位の名前。最上位の単位、子("rounds/ledger")、純粋な子の中の単位("rounds/ledger/core")、約束の正本、入口のどれか。
function unitOf(structure, relative) {
  const segments = relative.split("/");
  const top = segments[0];
  const pure = structure.pure.find((unit) => relative.startsWith(`${unit}/`));
  if (pure) return pure;
  // 入れ子の単位の下の下位ディレクトリは子である。地図に無い子は、kindOfが「不明」にする。
  if (structure.children[top] && segments.length > 2) {
    return `${top}/${segments[1]}`;
  }
  return top;
}

function kindOf(structure, unit) {
  if (structure.roots.includes(unit)) return "root";
  if (structure.entries.includes(unit)) return "entry";
  if (structure.pure.includes(unit)) return "pure";
  const [top, child] = unit.split("/");
  if (child !== undefined && structure.children[top]?.[child]) return "child";
  if (child === undefined && unit in structure.units) return "unit";
  return "unknown";
}

function topOf(unit) {
  return unit.split("/")[0];
}

// 単位の外の単位を読んでよいかを返す。同じ単位の中は、呼ぶ側で除く。
function mayRead(structure, from, to) {
  const fromKind = kindOf(structure, from);
  const toKind = kindOf(structure, to);
  if (fromKind === "entry") return true;
  if (toKind === "root") return true;
  if (fromKind === "root") return false;
  if (fromKind === "pure") return toKind === "pure";
  if (toKind === "entry") return false;
  // 子の中の単位(rounds/ledger/core)は、それを含む子だけが読む。
  if (to.split("/").length > 2) return to.startsWith(`${from}/`);
  return mayReadUnit(structure, from, to);
}

function mayReadUnit(structure, from, to) {
  const fromTop = topOf(from);
  const toTop = topOf(to);
  if (fromTop === toTop) {
    const [, fromChild] = from.split("/");
    const [, toChild] = to.split("/");
    if (fromChild === undefined) return true;
    if (toChild === undefined) return false;
    return structure.children[fromTop][fromChild].includes(toChild);
  }
  if (to.includes("/")) return false;
  return (structure.units[fromTop] ?? []).includes(toTop);
}

function resolveLocal(fromFile, specifier) {
  const base = specifier.startsWith("@/")
    ? path.join(srcDir, specifier.slice(2))
    : path.resolve(path.dirname(fromFile), specifier);
  for (const suffix of RESOLVE_SUFFIXES) {
    const candidate = base + suffix;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return base;
}

function isLocal(specifier) {
  return specifier.startsWith(".") || specifier.startsWith("@/");
}

function packageNameOf(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

function listSources() {
  return fs
    .readdirSync(srcDir, { recursive: true })
    .map((entry) => toSlashes(String(entry)))
    .filter((relative) => SOURCE_FILE.test(relative))
    .sort();
}

function importsOf(file) {
  const text = fs.readFileSync(file, "utf8");
  return ts.preProcessFile(text, true, true).importedFiles.map((imported) => ({
    specifier: imported.fileName,
  }));
}

// 識別子として現れる保存のグローバル(`window.localStorage`の性質の名前を含む)。
function globalsUsed(file, names) {
  const text = fs.readFileSync(file, "utf8");
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    kind,
  );
  const found = new Set();
  const visit = (node) => {
    if (ts.isIdentifier(node) && names.has(node.text)) found.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function isOwner(owners, unit) {
  return owners.some((owner) => unit === owner || unit.startsWith(`${owner}/`));
}

function ownersOfExternal(structure, specifier) {
  return (
    structure.externals[specifier] ??
    structure.externals[packageNameOf(specifier)]
  );
}

function checkLocalImport(context, relative, unit, specifier) {
  const resolved = resolveLocal(path.join(srcDir, relative), specifier);
  const target = toSlashes(path.relative(srcDir, resolved));
  if (target.startsWith("..")) {
    context.report(relative, `src/の外を読む: ${specifier}`);
    return;
  }
  if (context.isPlain(relative) && resolved.endsWith(".tsx")) {
    context.report(relative, `既定の.tsが.tsxを読む: ${specifier}`);
  }
  // テストの補助は全ての検査の対象外なので、通常のファイルが読むと、検査をすり抜けた実装が混ざる。
  if (TEST_FILE.test(target)) {
    context.report(
      relative,
      `通常のファイルがテストの補助を読む: ${specifier}`,
    );
  }
  const targetUnit = unitOf(context.structure, target);
  if (targetUnit === unit) return;
  if (!mayRead(context.structure, unit, targetUnit)) {
    context.report(relative, `${unit}は${targetUnit}を読めない: ${specifier}`);
  }
}

function checkExternalImport(context, relative, unit, specifier) {
  const owners = ownersOfExternal(context.structure, specifier);
  if (owners && !isOwner(owners, unit)) {
    context.report(
      relative,
      `外部の${specifier}の持ち主は${owners.join("、")}: ${unit}`,
    );
  }
  if (context.isPlain(relative) && REACT_MODULE.test(specifier)) {
    context.report(relative, `既定の.tsが${specifier}を読む`);
  }
}

function checkGlobals(context, relative, unit) {
  const { globals } = context.structure;
  const used = globalsUsed(
    path.join(srcDir, relative),
    new Set(Object.keys(globals)),
  );
  for (const name of used) {
    if (!isOwner(globals[name], unit)) {
      context.report(
        relative,
        `保存のグローバル${name}を、持ち主でない${unit}が使う`,
      );
    }
  }
}

function checkPlacement(context, relative, unit) {
  if (kindOf(context.structure, unit) === "unknown") {
    context.report(relative, `依存の地図に無い置き場: ${unit}`);
  }
  if (
    relative === "routes.ts" &&
    importsOf(path.join(srcDir, relative)).length
  ) {
    context.report(relative, "経路の表はimportを持たない");
  }
}

function checkFile(context, relative) {
  const unit = unitOf(context.structure, relative);
  const imports = importsOf(path.join(srcDir, relative));
  for (const { specifier } of imports) {
    if (/(^|\/)apps\/web\//.test(specifier) || /\.\.\/web\//.test(specifier)) {
      context.report(relative, `旧い側を読む: ${specifier}`);
    }
  }
  if (TEST_FILE.test(relative)) return;
  checkPlacement(context, relative, unit);
  for (const { specifier } of imports) {
    if (isLocal(specifier)) {
      checkLocalImport(context, relative, unit, specifier);
    } else {
      checkExternalImport(context, relative, unit, specifier);
    }
  }
  checkGlobals(context, relative, unit);
}

// 単位の間の向きに循環が無いこと(地図そのものの検査)。
function checkAcyclic(context) {
  const { units, children } = context.structure;
  const graphs = [units, ...Object.values(children)];
  for (const graph of graphs) {
    const state = new Map();
    const visit = (name, trail) => {
      if (state.get(name) === "done") return;
      if (state.get(name) === "open") {
        context.report(
          "structure.json",
          `向きの循環: ${[...trail, name].join(" → ")}`,
        );
        return;
      }
      state.set(name, "open");
      for (const next of graph[name] ?? []) visit(next, [...trail, name]);
      state.set(name, "done");
    };
    for (const name of Object.keys(graph)) visit(name, []);
  }
}

function sameSet(left, right) {
  return (
    left.length === right.length && left.every((item) => right.includes(item))
  );
}

function checkPureConfig(context) {
  const config = readJson(path.join(packageDir, "tsconfig.pure.json"));
  const pureGlobs = context.structure.pure.map((unit) => `src/${unit}/**/*.ts`);
  const rootGlobs = context.structure.roots.flatMap((root) =>
    root.endsWith(".ts") ? [`src/${root}`] : [`src/${root}/**/*.ts`],
  );
  for (const glob of pureGlobs) {
    if (!config.include.includes(glob)) {
      context.report(
        "tsconfig.pure.json",
        `純粋な単位がincludeに無い: ${glob}`,
      );
    }
  }
  for (const glob of config.include) {
    if (!pureGlobs.includes(glob) && !rootGlobs.includes(glob)) {
      context.report(
        "tsconfig.pure.json",
        `純粋な単位でも約束の正本でもない: ${glob}`,
      );
    }
  }
}

// biome.jsonの、新しい側の名指しの純粋さ(noRestrictedGlobals)の除外は、nonPlainTsとbrowser-*.tsに一致する。
function checkBiomeList(context) {
  const biome = readJson(path.join(packageDir, "..", "..", "biome.json"));
  const prefix = "apps/web-next/src/";
  const override = biome.overrides.find(
    (candidate) =>
      candidate.includes.some((glob) => glob.startsWith(prefix)) &&
      candidate.linter?.rules?.style?.noRestrictedGlobals,
  );
  if (!override) {
    context.report("biome.json", "新しい側の名指しの純粋さの設定が無い");
    return;
  }
  const excluded = override.includes
    .filter((glob) => glob.startsWith(`!${prefix}`))
    .map((glob) => glob.slice(prefix.length + 1));
  const expected = [...context.structure.nonPlainTs, "**/browser-*.ts"];
  if (!sameSet(excluded, expected)) {
    context.report(
      "biome.json",
      `名指しの純粋さの除外(${excluded.join(", ")})が、nonPlainTsとbrowser-*.ts(${expected.join(", ")})に一致しない`,
    );
  }
}

function main() {
  const structure = readJson(path.join(packageDir, "structure.json"));
  const nonPlain = structure.nonPlainTs.map(globToRegExp);
  const problems = [];
  const context = {
    structure,
    isPlain: (relative) =>
      relative.endsWith(".ts") && !nonPlain.some((glob) => glob.test(relative)),
    report: (file, message) => problems.push(`${file}  ${message}`),
  };
  checkAcyclic(context);
  checkPureConfig(context);
  checkBiomeList(context);
  for (const relative of listSources()) checkFile(context, relative);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(`構造の検査に失敗しました(${problems.length}件)。`);
    process.exitCode = 1;
  }
}

main();
