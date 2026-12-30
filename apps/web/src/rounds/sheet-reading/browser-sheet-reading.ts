// 写真の認識のブラウザ側の実装。写真の復号、Web Workerでの認識、部品の取得の要求と状態を、`createSheetReading`へつなぐ。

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
import { createSheetReading, type SheetReading } from "./sheet-reading";

// 認識の入力にする写真の長辺(画素)。モデルの入力(1024)より十分大きく、補正の標本に足りる。
const PHOTO_LONG_SIDE = 2000;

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

// 版の部品の認識のコードを、新しいWorkerで動かし、1枚の認識の結果を返す。終わったらWorkerを閉じる(メモリを戻す)。
function recognize(image: Gray, version: string): Promise<Int32Array> {
  return new Promise((resolve, reject) => {
    const base = new URL(`${PARTS_BASE}/${version}/`, location.origin).href;
    const worker = new Worker(`${base}worker.js`, { type: "module" });
    worker.onmessage = (event: MessageEvent<SheetWorkerResponse>) => {
      worker.terminate();
      if (event.data.kind === "done") resolve(event.data.classes);
      else reject(new Error(event.data.message));
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message));
    };
    const request: SheetWorkerRequest = { image, base };
    worker.postMessage(request, [image.data.buffer]);
  });
}

export function createBrowserSheetReading(deps: {
  storage: Pick<DeviceStorage, "local">;
  identity: IdentityReader;
}): SheetReading {
  return createSheetReading({
    ...deps,
    parts: {
      version: async () => (await readPartsManifest())?.version ?? null,
      prepare: () => void requestPartsPreparation(),
    },
    decodePhoto,
    recognize,
  });
}
