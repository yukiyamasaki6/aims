"use client";

import { useState } from "react";

type Held<Change> = { change: Change; applied: boolean };

// 送った変更を、`source`(サーバーの値)の新しい取得が届くまで、送った順に持つ。使う側が`source`に順に重ねて示す。
// `source`は、新しい取得が届いたときにだけ参照が変わるものを渡す。参照が変わると、効いた変更だけを外し、応答待ちの変更は残す。
export function useHeldChanges<Change>(source: unknown) {
  const [held, setHeld] = useState<Held<Change>[]>([]);
  const [seen, setSeen] = useState(source);
  // 効果で外すと、届いた値に効いた変更を重ねた表示が一瞬出るので、描画中に外す。
  if (seen !== source) {
    setSeen(source);
    setHeld((all) => all.filter((one) => !one.applied));
  }

  // `send`は、変更が効いたかを返す。効かなかった変更は外す。`send`が拒否すると変更が残るので、失敗は拒否でなく偽で返す。
  async function hold(change: Change, send: () => Promise<boolean>) {
    const own = { change, applied: false };
    setHeld((all) => [...all, own]);
    const applied = await send();
    setHeld((all) =>
      applied
        ? all.map((one) => (one === own ? { change, applied } : one))
        : all.filter((one) => one !== own),
    );
  }

  return { changes: held.map((one) => one.change), hold };
}
