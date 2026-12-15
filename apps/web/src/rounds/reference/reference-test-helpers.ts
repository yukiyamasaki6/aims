import type { TargetFaceOption } from "../rules";
import { TARGET_FACE_SELECT } from "./reference-columns";

// 配布済みの端末が残した的の写しを、保存の名前と値の形のまま置く。
export function storeTargetFaceCopy(
  userId: string,
  faces: readonly TargetFaceOption[],
): void {
  localStorage.setItem(
    `aims:reference:target-faces:${userId}`,
    JSON.stringify({ shape: TARGET_FACE_SELECT, data: faces }),
  );
}
