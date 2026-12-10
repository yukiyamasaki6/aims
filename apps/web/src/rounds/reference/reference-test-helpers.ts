import type { TargetFaceOption } from "../rules";
import { TARGET_FACE_SELECT } from "./reference-columns";

// 端末の的の写しが一緒に保存する、取得の列(保存の形の印)。E2Eが、保存された写しを見分けるときに読む。
export const TARGET_FACE_COPY_SHAPE = TARGET_FACE_SELECT;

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
