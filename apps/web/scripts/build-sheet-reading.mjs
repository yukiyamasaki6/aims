// 写真の認識の部品を、配信の置き場(public/sheet-reading)に作る(`pnpm build`・`pnpm preview`の前段)。
// 部品は、認識のWorker(コードと実行環境のJSを1つに束ねたもの)、実行環境のWebAssembly、モデルの3つである。
// 版は、3つのファイルの内容のハッシュから決める。最新の版の一覧(latest.json)は、Service Workerが取得の対象を知るために読む。
// モデルは既定で半精度(sheet-reading-model/model.onnx)。環境変数SHEET_READING_MODELに別のONNXのパスを渡すと、それを使う(単精度への切り替え)。
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "public", "sheet-reading");
const modelPath =
  process.env.SHEET_READING_MODEL ??
  path.join(root, "sheet-reading-model", "model.onnx");
const wasmPath = path.join(
  root,
  "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm",
);

const bundle = await build({
  entryPoints: [
    path.join(root, "src/rounds/sheet-reading/browser-sheet-worker.ts"),
  ],
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
});

const contents = {
  "worker.js": Buffer.from(bundle.outputFiles[0].contents),
  "ort-wasm-simd-threaded.wasm": fs.readFileSync(wasmPath),
  "model.onnx": fs.readFileSync(modelPath),
};
const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const files = Object.entries(contents).map(([name, buffer]) => ({
  name,
  size: buffer.byteLength,
  hash: sha256(buffer),
}));
const version = sha256(files.map((f) => f.hash).join()).slice(0, 12);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, version), { recursive: true });
for (const [name, buffer] of Object.entries(contents)) {
  fs.writeFileSync(path.join(out, version, name), buffer);
}
fs.writeFileSync(
  path.join(out, "latest.json"),
  JSON.stringify({ version, files }),
);
console.log(`sheet-reading: ${version} (${files.length} files)`);
