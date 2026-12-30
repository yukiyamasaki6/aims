// 写真の認識のブラウザ側の実装。WebGPUの対応の検出、写真の復号、Web Workerでの認識、部品の取得の要求と状態を、`createSheetReading`へつなぐ。
import type { IdentityReader } from "@/session";
import {
  PARTS_BASE,
  readPartsManifest,
  requestPartsPreparation,
} from "@/sheet-parts";
import type { DeviceStorage } from "@/storage";
import type {
  SheetWorkerRequest,
  SheetWorkerResponse,
} from "./browser-sheet-worker";
import { fitSize, grayOfRgba } from "./gray";
import type { Gray } from "./rectify";
import {
  createSheetReading,
  type GpuSupport,
  type SheetReading,
} from "./sheet-reading";

// 認識の入力にする写真の長辺(画素)。モデルの入力(1024)より十分大きく、補正の標本に足りる。
const PHOTO_LONG_SIDE = 2000;

// WebGPUの最小限の型(型の定義を足さないため)。
type GpuAdapter = { features: { has(name: string): boolean } };
type Gpu = { requestAdapter(): Promise<GpuAdapter | null> };

async function gpuSupport(): Promise<GpuSupport> {
  const gpu = (navigator as unknown as { gpu?: Gpu }).gpu;
  if (!gpu) return "none";
  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) return "none";
    return adapter.features.has("shader-f16") ? "fp16" : "fp32";
  } catch {
    return "none";
  }
}

async function decodePhoto(photo: Blob): Promise<Gray> {
  const bitmap = await createImageBitmap(photo, {
    imageOrientation: "from-image",
  });
  const { width, height } = fitSize(
    bitmap.width,
    bitmap.height,
    PHOTO_LONG_SIDE,
  );
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("画像を描けません。");
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return grayOfRgba(
    context.getImageData(0, 0, width, height).data,
    width,
    height,
  );
}

// 認識のWorkerは、画面を開いている間だけ持つ(モデルとシェーダーを用意した状態を保つ)。
function createRecognizer() {
  let worker: Worker | null = null;
  let loaded = "";

  function workerOf(version: string): Worker {
    if (worker && loaded === version) return worker;
    worker?.terminate();
    loaded = version;
    worker = new Worker(`${PARTS_BASE}/${version}/worker.js`, {
      type: "module",
    });
    return worker;
  }

  // 認識の呼び出しは、1つずつ順に行う(用意の途中に読みを始めても、前の呼び出しが終わってから動く)。
  let queue: Promise<unknown> = Promise.resolve();
  function call(
    version: string,
    request: SheetWorkerRequest,
    transfer: Transferable[] = [],
  ) {
    const run = () =>
      new Promise<SheetWorkerResponse>((resolve, reject) => {
        const target = workerOf(version);
        target.onmessage = (event: MessageEvent<SheetWorkerResponse>) =>
          resolve(event.data);
        target.onerror = (event) => reject(new Error(event.message));
        target.postMessage(request, transfer);
      });
    const result = queue.then(run, run);
    queue = result.catch(() => {});
    return result;
  }
  const baseOf = (version: string) =>
    new URL(`${PARTS_BASE}/${version}/`, location.origin).href;

  return {
    async warm(version: string, group: string) {
      const response = await call(version, {
        type: "warm",
        base: baseOf(version),
        group,
      });
      if (response.kind === "failed") throw new Error(response.message);
    },
    async recognize(image: Gray, version: string, group: string) {
      const response = await call(
        version,
        { type: "read", base: baseOf(version), group, image },
        [image.data.buffer],
      );
      if (response.kind !== "done") {
        throw new Error(
          response.kind === "failed"
            ? response.message
            : "認識に失敗しました。",
        );
      }
      return response.read;
    },
    release() {
      worker?.terminate();
      worker = null;
      loaded = "";
    },
  };
}

export function createBrowserSheetReading(deps: {
  storage: Pick<DeviceStorage, "local">;
  identity: IdentityReader;
}): SheetReading {
  const recognizer = createRecognizer();
  return createSheetReading({
    ...deps,
    gpuSupport,
    parts: {
      version: async (group) =>
        (await readPartsManifest(group))?.version ?? null,
      prepare: (group) => requestPartsPreparation(group),
    },
    decodePhoto,
    recognize: recognizer.recognize,
    warm: recognizer.warm,
    release: recognizer.release,
  });
}
