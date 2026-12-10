// 構造の検査(`pnpm lint`の一部)。依存の地図(structure.json)を読み、src/の全てのimport(`import`、`export … from`、`import()`)を解決して、次を確かめる。
// - 単位の間の向き(docs/architecture.mdの規則2)、子の間の向き、純粋な単位が読む先(規則5)、約束の正本が読む先
// - 外部のパッケージの持ち主と、保存のグローバルの持ち主(規則4、規則8)
// - 既定の.ts(nonPlainTsに当たらない.ts)が、React・Next.jsと.tsxを読まないこと(規則5)
// - 地図に無い置き場が無いこと、経路の表(routes.ts)がimportを持たないこと、通常のファイルがテストの補助を読まないこと
// - tsconfig.pure.jsonのincludeとpureの一致、biome.jsonの名指しの純粋さの除外とnonPlainTsの一致
// - 公開面(index.ts)が輸出する名前は、単位の外に読み手を持つ(ほかの単位のテストを含む。規則1)
// - 依存の地図に書いた向きは、全て通常のファイルが使う(規則2)
// - ほかの単位の生成関数(`create`で始まる名前)を呼ぶのは、入口と、その単位の親だけ(規則3)
// - テストは、ほかの単位の内部を読まない(公開面と、テストの補助だけを読む。5節)
// 公開面(index.tsだけを読む、規則1)はBiomeが確かめる。上の最後の項目を除き、テストとテスト補助は確かめない。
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

const sources = new Map();

function sourceOf(file) {
  if (!sources.has(file)) {
    const text = fs.readFileSync(file, "utf8");
    const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    sources.set(
      file,
      ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind),
    );
  }
  return sources.get(file);
}

// 1つのimportか再輸出の、名前の対応(ファイルの中での名前 → 読まれる側の輸出の名前)。
// 既定と名前空間の読みと`export *`は、全ての名前を読むとみなす(`*`)。
function namesOf(statement, isImport) {
  const names = new Map();
  const clause = isImport ? statement.importClause : undefined;
  const named = isImport ? clause?.namedBindings : statement.exportClause;
  if (clause?.name) names.set(clause.name.text, "*");
  if (named && "elements" in named) {
    for (const { name, propertyName } of named.elements) {
      names.set(name.text, (propertyName ?? name).text);
    }
  } else if (named || !isImport) {
    names.set("*", "*");
  }
  return names;
}

// importと再輸出の宣言ごとの、指定子と名前の対応。
function bindingsOf(file) {
  const bindings = [];
  for (const statement of sourceOf(file).statements) {
    const isImport = ts.isImportDeclaration(statement);
    if (!isImport && !ts.isExportDeclaration(statement)) continue;
    if (!statement.moduleSpecifier) continue;
    bindings.push({
      specifier: statement.moduleSpecifier.text,
      names: namesOf(statement, isImport),
    });
  }
  return bindings;
}

// ファイルの中で呼ぶ、識別子の関数の名前。
function calledNames(file) {
  const found = new Set();
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      found.add(node.expression.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceOf(file));
  return found;
}

// 識別子として現れる保存のグローバル(`window.localStorage`の性質の名前を含む)。
function globalsUsed(file, names) {
  const source = sourceOf(file);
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
  if (TEST_FILE.test(relative)) return;
  const unit = unitOf(context.structure, relative);
  const imports = importsOf(path.join(srcDir, relative));
  checkPlacement(context, relative, unit);
  for (const { specifier } of imports) {
    if (isLocal(specifier)) {
      checkLocalImport(context, relative, unit, specifier);
    } else {
      checkExternalImport(context, relative, unit, specifier);
    }
  }
  checkGlobals(context, relative, unit);
  checkFactoryCalls(context, relative, unit);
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

// biome.jsonの、名指しの純粋さ(noRestrictedGlobals)の除外は、nonPlainTsとbrowser-*.tsに一致する。
function checkBiomeList(context) {
  const biome = readJson(path.join(packageDir, "..", "..", "biome.json"));
  const prefix = "apps/web/src/";
  const override = biome.overrides.find(
    (candidate) =>
      candidate.includes.some((glob) => glob.startsWith(prefix)) &&
      candidate.linter?.rules?.style?.noRestrictedGlobals,
  );
  if (!override) {
    context.report("biome.json", "名指しの純粋さの設定が無い");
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

function isUnitKind(structure, unit) {
  return ["unit", "child", "pure"].includes(kindOf(structure, unit));
}

function isFaceOf(unit, target) {
  return target === `${unit}/index.ts`;
}

// 全てのファイルのローカルのimportを、解決した先と一緒に集める。
function collectImports(relatives) {
  return relatives.flatMap((relative) =>
    bindingsOf(path.join(srcDir, relative))
      .filter(({ specifier }) => isLocal(specifier))
      .map(({ specifier, names }) => ({
        relative,
        specifier,
        names,
        target: toSlashes(
          path.relative(
            srcDir,
            resolveLocal(path.join(srcDir, relative), specifier),
          ),
        ),
      })),
  );
}

// 公開面ごとに、単位の外から読まれる名前を集める。
function namesReadFromOutside(structure, imports) {
  const read = new Map();
  for (const { relative, target, names } of imports) {
    if (!target.endsWith("/index.ts")) continue;
    if (unitOf(structure, relative) === unitOf(structure, target)) continue;
    const set = read.get(target) ?? new Set();
    for (const name of names.values()) set.add(name);
    read.set(target, set);
  }
  return read;
}

// 公開面の輸出は、単位の外に読み手を持つ。読み手には、ほかの単位のテストと、親の公開面の再輸出を含む。
function checkFaceReaders(context, relatives, imports) {
  const { structure } = context;
  const read = namesReadFromOutside(structure, imports);
  for (const relative of relatives) {
    const unit = unitOf(structure, relative);
    if (!isFaceOf(unit, relative) || !isUnitKind(structure, unit)) continue;
    const readers = read.get(relative) ?? new Set();
    if (readers.has("*")) continue;
    const exported = bindingsOf(path.join(srcDir, relative)).flatMap(
      ({ names }) => [...names.keys()],
    );
    for (const name of exported.filter((name) => !readers.has(name))) {
      context.report(relative, `公開面の${name}に、単位の外の読み手が無い`);
    }
  }
}

// 依存の地図の向きのうち、通常のファイルのimportに現れるもの("from→to")。子の向きは"top/from→top/to"。
function usedDirections(structure, imports) {
  const used = new Set();
  const childOf = (relative) => {
    const [top, child, ...rest] = relative.split("/");
    return structure.children[top] && rest.length > 0 ? child : undefined;
  };
  for (const { relative, target } of imports) {
    if (TEST_FILE.test(relative)) continue;
    const fromTop = topOf(relative);
    const toTop = topOf(target);
    if (fromTop !== toTop) used.add(`${fromTop}→${toTop}`);
    const fromChild = childOf(relative);
    const toChild = childOf(target);
    if (fromTop === toTop && fromChild && toChild && fromChild !== toChild) {
      used.add(`${fromTop}/${fromChild}→${fromTop}/${toChild}`);
    }
  }
  return used;
}

// 依存の地図に書いた向きは、全て使われている。
function checkDirectionsUsed(context, imports) {
  const { units, children } = context.structure;
  const used = usedDirections(context.structure, imports);
  const written = [
    ...Object.entries(units).flatMap(([from, tos]) =>
      tos.map((to) => `${from}→${to}`),
    ),
    ...Object.entries(children).flatMap(([top, graph]) =>
      Object.entries(graph).flatMap(([from, tos]) =>
        tos.map((to) => `${top}/${from}→${top}/${to}`),
      ),
    ),
  ];
  for (const direction of written) {
    if (!used.has(direction)) {
      context.report("structure.json", `使われていない向き: ${direction}`);
    }
  }
}

// ほかの単位の生成関数を呼ぶのは、入口と、その単位の親だけ。
function checkFactoryCalls(context, relative, unit) {
  const { structure } = context;
  if (kindOf(structure, unit) === "entry") return;
  const file = path.join(srcDir, relative);
  const called = calledNames(file);
  for (const { specifier, names } of bindingsOf(file)) {
    if (!isLocal(specifier)) continue;
    const target = toSlashes(
      path.relative(srcDir, resolveLocal(file, specifier)),
    );
    const targetUnit = unitOf(structure, target);
    if (targetUnit === unit || !isUnitKind(structure, targetUnit)) continue;
    if (targetUnit.startsWith(`${unit}/`)) continue;
    for (const [local, imported] of names) {
      if (imported.startsWith("create") && called.has(local)) {
        context.report(
          relative,
          `ほかの単位(${targetUnit})の生成関数${imported}を呼ぶのは、入口と親だけ`,
        );
      }
    }
  }
}

// テストは、ほかの単位の内部を読まない(公開面と、テストの補助と、約束の正本・入口だけを読む)。
function checkTestImports(context, imports) {
  const { structure } = context;
  for (const { relative, specifier, target } of imports) {
    if (!TEST_FILE.test(relative) || TEST_FILE.test(target)) continue;
    const unit = unitOf(structure, relative);
    const targetUnit = unitOf(structure, target);
    if (targetUnit === unit || !isUnitKind(structure, targetUnit)) continue;
    if (!isFaceOf(targetUnit, target)) {
      context.report(
        relative,
        `テストが、ほかの単位(${targetUnit})の内部を読む: ${specifier}`,
      );
    }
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
  const relatives = listSources();
  const imports = collectImports(relatives);
  for (const relative of relatives) checkFile(context, relative);
  checkFaceReaders(context, relatives, imports);
  checkDirectionsUsed(context, imports);
  checkTestImports(context, imports);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(`構造の検査に失敗しました(${problems.length}件)。`);
    process.exitCode = 1;
  }
}

main();
