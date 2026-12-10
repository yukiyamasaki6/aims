import { useEffect, useRef } from "react";
import { useAccount } from "./account-context";
import {
  type GoogleReturn,
  linkGoogleReturnOf,
  withoutGoogleReturn,
} from "./google-return";

// 読み込み後に1回、Googleアカウントの追加の戻りを読む。戻りなら、戻りを外したURLに書き換えてから、設定パネルを分類「アカウント」で開く(`open`。書き換える前に開くと、積んだ項目のURLに戻りが残る)。
// 読んだ戻りは、Googleの行が開いたときに1回だけ取り出す(返す関数。`AccountSettings`の`takeGoogleReturn`へ渡す)。
export function useGoogleReturn(open: () => void): () => GoogleReturn | null {
  const { pageNavigation } = useAccount();
  const googleReturn = useRef<GoogleReturn | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 読み込み後に1回だけ読む(戻りは外すため、2回目は何もしない)。
  useEffect(() => {
    const { pathname, search } = window.location;
    googleReturn.current = linkGoogleReturnOf(search);
    if (googleReturn.current === null) return;
    pageNavigation.replace(pathname + withoutGoogleReturn(search));
    open();
  }, []);
  return () => {
    const taken = googleReturn.current;
    googleReturn.current = null;
    return taken;
  };
}
