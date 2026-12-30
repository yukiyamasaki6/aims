import type { IdentityReader } from "@/session";
import type { DeviceStorage } from "@/storage";
import type { Gray } from "./rectify";
import { createSheetOrigins, type SheetOrigins } from "./sheet-origins";
import { type SheetRead, sheetRoundOf } from "./sheet-round";

// 端末のWebGPUの対応。noneは使えない、fp16は半精度の計算(shader-f16)も使える、fp32は単精度だけ使える。
// 配る部品の組(モデルの精度)は、この値から決める。
export type GpuSupport = "none" | "fp16" | "fp32";

// 写真を読んだ結果。unsupported: この端末は使えない。preparing: 部品の取得が終わっていない。nothing: 矢が1本も読めなかった。
export type SheetReadResult =
  | { kind: "unsupported" }
  | { kind: "preparing" }
  | { kind: "nothing" }
  | { kind: "read"; read: SheetRead; version: string };

export type SheetReading = {
  origins: SheetOrigins;
  support(): Promise<GpuSupport>;
  // 端末で使える部品の版。取得し終えていなければnull(準備中)。
  version(): Promise<string | null>;
  // 部品の取得を求める。使えない端末では何もしない。
  requestPreparation(): Promise<void>;
  // 認識の用意(モデルの読み込みとシェーダーの用意)を先に済ませる。使えない端末と準備中は何もしない。
  warmUp(): Promise<void>;
  // 用意した認識を手放す(メモリを戻す)。
  release(): void;
  // 写真を読む。写真は端末の外へ出ず、保存もしない。
  read(photo: Blob): Promise<SheetReadResult>;
};

export function createSheetReading(deps: {
  storage: Pick<DeviceStorage, "local">;
  identity: IdentityReader;
  gpuSupport(): Promise<GpuSupport>;
  parts: {
    version(group: string): Promise<string | null>;
    prepare(group: string): Promise<void>;
  };
  // 写真を、認識の入力にする濃淡の画像へ直す。
  decodePhoto(photo: Blob): Promise<Gray>;
  // 濃淡の画像を、版の部品(精度groupのモデル)で認識し、読みの結果を返す。
  recognize(image: Gray, version: string, group: string): Promise<SheetRead>;
  warm(version: string, group: string): Promise<void>;
  release(): void;
}): SheetReading {
  const groupOf = async () => {
    const support = await deps.gpuSupport();
    return support === "none" ? null : support;
  };
  return {
    origins: createSheetOrigins(deps),
    support: deps.gpuSupport,
    async version() {
      const group = await groupOf();
      return group === null ? null : deps.parts.version(group);
    },
    async requestPreparation() {
      const group = await groupOf();
      if (group !== null) await deps.parts.prepare(group);
    },
    async warmUp() {
      const group = await groupOf();
      if (group === null) return;
      const version = await deps.parts.version(group);
      if (version !== null) await deps.warm(version, group);
    },
    release: deps.release,
    async read(photo) {
      const group = await groupOf();
      if (group === null) return { kind: "unsupported" };
      const version = await deps.parts.version(group);
      if (version === null) return { kind: "preparing" };
      const read = await deps.recognize(
        await deps.decodePhoto(photo),
        version,
        group,
      );
      if (sheetRoundOf(read, "2000-01-01") === null) return { kind: "nothing" };
      return { kind: "read", read, version };
    },
  };
}
