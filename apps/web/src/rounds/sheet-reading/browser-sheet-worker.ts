// 写真の認識のWeb Workerの入口。認識の部品(モデルと実行環境)と一緒に、1つのファイルへ束ねて配る(`scripts/build-sheet-reading.mjs`)。
// 主スレッドから濃淡の画像を受け、傾きと遠近を直して1024×1024にし、WebGPUでモデルを動かし、後段の読みで矢・属性・日付を求める。
import { env, InferenceSession, Tensor } from "onnxruntime-web/webgpu";
import { readSheet } from "./read-sheet";
import { type Gray, rectifyToSquare } from "./rectify";
import type { SheetRead } from "./sheet-round";

const SIDE = 1024;

export type SheetWorkerRequest =
  // 部品の置き場(末尾のスラッシュを含む絶対URL)と、モデルの精度(fp16かfp32)。
  | { type: "warm"; base: string; group: string }
  | { type: "read"; base: string; group: string; image: Gray };
export type SheetWorkerResponse =
  | { kind: "warmed" }
  | { kind: "done"; read: SheetRead; timings: Record<string, number> }
  | { kind: "failed"; message: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SheetWorkerRequest>) => void) | null;
  postMessage(message: SheetWorkerResponse): void;
};

let session: Promise<InferenceSession> | null = null;

function sessionOf(base: string, group: string): Promise<InferenceSession> {
  env.wasm.numThreads = 1;
  env.wasm.wasmPaths = { wasm: `${base}ort-wasm-simd-threaded.asyncify.wasm` };
  session ??= InferenceSession.create(`${base}model-${group}.onnx`, {
    executionProviders: ["webgpu"],
    graphOptimizationLevel: "all",
  });
  return session;
}

async function infer(base: string, group: string, square: Uint8Array) {
  const input = new Float32Array(square.length);
  for (let i = 0; i < square.length; i++) input[i] = square[i] / 255;
  const outputs = await (await sessionOf(base, group)).run({
    image: new Tensor("float32", input, [1, 1, SIDE, SIDE]),
  });
  return {
    arrows: outputs.arrows.data as Float32Array,
    numbers: outputs.numbers.data as Float32Array,
  };
}

scope.onmessage = async (event) => {
  try {
    const request = event.data;
    if (request.type === "warm") {
      // 最初の実行は、シェーダーの用意とコードの最適化に時間がかかるので、模様のある画像で全工程を先に2回動かす。
      const width = 2000;
      const height = 1500;
      const data = new Uint8Array(width * height);
      for (let i = 0; i < data.length; i++) {
        data[i] =
          ((i % width) % 40 < 3 || Math.floor(i / width) % 40 < 3 ? 40 : 220) +
          (i % 7);
      }
      for (let n = 0; n < 2; n++) {
        const square = rectifyToSquare({ data, width, height }, SIDE);
        const { arrows, numbers } = await infer(
          request.base,
          request.group,
          square,
        );
        readSheet(arrows, numbers);
      }
      scope.postMessage({ kind: "warmed" });
      return;
    }
    const t0 = performance.now();
    const square = rectifyToSquare(request.image, SIDE);
    const t1 = performance.now();
    const { arrows, numbers } = await infer(
      request.base,
      request.group,
      square,
    );
    const t2 = performance.now();
    const read = readSheet(arrows, numbers);
    const t3 = performance.now();
    scope.postMessage({
      kind: "done",
      read,
      timings: { rectify: t1 - t0, inference: t2 - t1, reader: t3 - t2 },
    });
  } catch (error) {
    scope.postMessage({
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
