// 写真の認識のWeb Workerの入口。認識の部品(モデルと実行環境)と一緒に、1つのファイルへ束ねて配る(`scripts/build-sheet-reading.mjs`)。
// 画面の主スレッドから濃淡の画像を受け、傾きと遠近を直して1024×1024にし、モデルで矢の枠ごとのクラスを返す。
import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm";
import { type Gray, rectifyToSquare } from "./rectify";

const SIDE = 1024;
const ARROW_SLOTS = 144;
const CLASSES = 13;

export type SheetWorkerRequest = {
  image: Gray;
  // 部品の置き場(末尾のスラッシュを含む絶対URL)。
  base: string;
};
export type SheetWorkerResponse =
  | { kind: "done"; classes: Int32Array }
  | { kind: "failed"; message: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SheetWorkerRequest>) => void) | null;
  postMessage(message: SheetWorkerResponse): void;
};

let session: Promise<InferenceSession> | null = null;

function sessionOf(base: string): Promise<InferenceSession> {
  env.wasm.numThreads = 1;
  env.wasm.wasmPaths = { wasm: `${base}ort-wasm-simd-threaded.wasm` };
  session ??= InferenceSession.create(`${base}model.onnx`, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  return session;
}

// 各枠の13クラスの対数確率から、最大のクラスを選ぶ。
function argmaxOf(logProbs: Float32Array): Int32Array {
  const classes = new Int32Array(ARROW_SLOTS);
  for (let slot = 0; slot < ARROW_SLOTS; slot++) {
    let best = 0;
    for (let c = 1; c < CLASSES; c++) {
      if (logProbs[slot * CLASSES + c] > logProbs[slot * CLASSES + best])
        best = c;
    }
    classes[slot] = best;
  }
  return classes;
}

scope.onmessage = async (event) => {
  try {
    const { image, base } = event.data;
    const square = rectifyToSquare(image, SIDE);
    const input = new Float32Array(square.length);
    for (let i = 0; i < square.length; i++) input[i] = square[i] / 255;
    const outputs = await (await sessionOf(base)).run({
      image: new Tensor("float32", input, [1, 1, SIDE, SIDE]),
    });
    scope.postMessage({
      kind: "done",
      classes: argmaxOf(outputs.arrows.data as Float32Array),
    });
  } catch (error) {
    scope.postMessage({
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
