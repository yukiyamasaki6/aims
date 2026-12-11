import type { Connectivity } from "@/signals";

// 今オンラインなら直ちに、オフラインなら次に通信が戻ったときに、1回だけlistenerを呼ぶ。返す関数で取り消す。
// 表示の読み直しの合図で、取得と反映の時点は決めない。
export type WhenOnline = (listener: () => void) => () => void;

// 接続の状態から合図を作る。返す関数の参照は変わらない(画面の読み直しの購読に使う)。
export function whenOnlineOf(connectivity: Connectivity): WhenOnline {
  return (listener) => {
    if (!connectivity.isOffline()) {
      listener();
      return () => {};
    }
    let stop: (() => void) | undefined = connectivity.onOnline(() => {
      stop?.();
      stop = undefined;
      listener();
    });
    return () => {
      stop?.();
      stop = undefined;
    };
  };
}
