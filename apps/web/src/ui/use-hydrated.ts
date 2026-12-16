import { useEffect, useState } from "react";

// サーバーの描画とクライアントの最初の描画ではfalse、マウントの後にtrue。
// 水和の前後で描き分ける必要がある部品が使う。
export function useHydrated(): boolean {
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  return hydrated;
}
