// 写真の認識の部品を、配信の置き場(public/sheet-reading)に作る(`pnpm build`・`pnpm preview`の前段)。
// 部品は、認識のWorker(コードと実行環境のJSを1つに束ねたもの)、実行環境のWebAssembly(WebGPU用)、モデル(重みだけ半精度で保存し、読み込み時に単精度へ戻す1つのファイル)である。
// 版は、全ファイルの内容のハッシュから決める。最新の版の一覧(latest.json)は、Service Workerが取得の対象を知るために読む。
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "public", "sheet-reading");
const models = path.join(root, "sheet-reading-model");
const wasmName = "ort-wasm-simd-threaded.asyncify.wasm";

const bundle = await build({
  entryPoints: [
    path.join(root, "src/rounds/sheet-reading/browser-sheet-worker.ts"),
  ],
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: !process.env.NO_MINIFY,
});

const contents = {
  "worker.js": { body: Buffer.from(bundle.outputFiles[0].contents) },
  [wasmName]: {
    body: fs.readFileSync(
      path.join(root, "node_modules/onnxruntime-web/dist", wasmName),
    ),
  },
  "model.onnx": { body: fs.readFileSync(path.join(models, "model.onnx")) },
};
const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const files = Object.entries(contents).map(([name, { body }]) => ({
  name,
  size: body.byteLength,
  hash: sha256(body),
}));
const version = sha256(files.map((f) => f.hash).join()).slice(0, 12);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, version), { recursive: true });
for (const [name, { body }] of Object.entries(contents)) {
  fs.writeFileSync(path.join(out, version, name), body);
}
fs.writeFileSync(
  path.join(out, "latest.json"),
  JSON.stringify({ version, files }),
);
console.log(`sheet-reading: ${version} (${files.length} files)`);
