import type { IdentityReader } from "@/session";
import type { DeviceStorage } from "@/storage";
import type { SheetRoundInput } from "../rules";
import { distancesOf } from "./read-arrows";
import type { Gray } from "./rectify";
import { createSheetOrigins, type SheetOrigins } from "./sheet-origins";

// 写真を読んだ結果。準備中は、部品が使えない。読めなかったは、矢が1本も読めなかった。
export type SheetReadResult =
  | { kind: "preparing" }
  | { kind: "nothing" }
  | { kind: "read"; distances: SheetRoundInput["distances"]; version: string };

export type SheetReading = {
  origins: SheetOrigins;
  // 使える部品の版。取得し終えていなければnull(準備中)。
  version(): Promise<string | null>;
  // 部品の取得を求める。
  requestPreparation(): void;
  // 写真を読む。写真は端末の外へ出ず、保存もしない。
  read(photo: Blob): Promise<SheetReadResult>;
};

export function createSheetReading(deps: {
  storage: Pick<DeviceStorage, "local">;
  identity: IdentityReader;
  parts: { version(): Promise<string | null>; prepare(): void };
  // 写真を、認識の入力にする濃淡の画像へ直す。
  decodePhoto(photo: Blob): Promise<Gray>;
  // 濃淡の画像を、版の部品で認識し、矢の枠ごとの最大確率のクラス(144)を返す。
  recognize(image: Gray, version: string): Promise<ArrayLike<number>>;
}): SheetReading {
  return {
    origins: createSheetOrigins(deps),
    version: deps.parts.version,
    requestPreparation: deps.parts.prepare,
    async read(photo) {
      const version = await deps.parts.version();
      if (version === null) return { kind: "preparing" };
      const classes = await deps.recognize(
        await deps.decodePhoto(photo),
        version,
      );
      const distances = distancesOf(classes);
      return distances === null
        ? { kind: "nothing" }
        : { kind: "read", distances, version };
    },
  };
}
