// レフトパネルの「チーム」の開閉の状態。端末に1つ覚え、ドロワーと縦の列で同じ状態を読む。
import {
  type DeviceStorage,
  type ValueShapeHistory,
  versionedValueOf,
} from "@/storage";

export const SECTION_STORAGE_KEY = "aims:teams-section";

// 開閉の保存の形の版の規則の表。版1は、閉じていることを表す文字列`closed`だけである(開いているときは保存しない)。形を変えたら段を足し、描画の前に保存を直接読むスクリプト(`team-section-mark.ts`)も直す。
const SECTION_HISTORY: ValueShapeHistory<"closed"> = {
  floor: 1,
  steps: [],
  readFirst(raw) {
    if (raw !== "closed") throw new Error("チームの開閉の保存が読めない");
    return raw;
  },
  writeFirst: (value) => value as string,
};

// 保存の領域は、状態を初めて読むときに触る(生成と事前描画では触らない)。ほかのタブの変更は、次の読み込みで反映する。
export function createTeamSectionState(storage: Pick<DeviceStorage, "local">) {
  const record = versionedValueOf<"closed">(
    storage.local(SECTION_STORAGE_KEY),
    SECTION_HISTORY,
  );
  let open: boolean | null = null;
  const listeners = new Set<() => void>();
  const isOpen = () => {
    open ??= record.read() === null;
    return open;
  };
  return {
    isOpen,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    toggle() {
      open = !isOpen();
      if (open) record.remove();
      else record.write("closed");
      for (const listener of listeners) listener();
    },
  };
}
