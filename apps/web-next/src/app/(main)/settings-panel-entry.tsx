"use client";

import { useEffect, useRef } from "react";
import {
  AccountSettings,
  type GoogleReturn,
  linkGoogleReturnOf,
  withoutGoogleReturn,
} from "@/account";
import { NoticeList, notices } from "@/content";
import {
  createBrowserPageNavigation,
  SettingsPanel,
  type SettingsRoute,
} from "@/shell";

// 設定パネルの入口。表示の中身(分類「アカウント」とその項目の画面、お知らせの一覧)を選んで、設定パネルの枠へ渡す。
export function SettingsPanelEntry({ route }: { route: SettingsRoute }) {
  const takeGoogleReturn = useGoogleReturn(route.open);
  return (
    <SettingsPanel view={route.view} onMove={route.move} onClose={route.close}>
      {route.view === "notices" ? (
        <NoticeList notices={notices} />
      ) : (
        route.view && (
          <AccountSettings
            view={route.view}
            onMove={route.move}
            onBack={route.back}
            takeGoogleReturn={takeGoogleReturn}
          />
        )
      )}
    </SettingsPanel>
  );
}

// 読み込み後に1回、Googleアカウントの追加の戻りを読む。戻りなら、戻りを外したURLに書き換えてから、設定パネルを分類「アカウント」で開く(書き換える前に開くと、積んだ項目のURLに戻りが残る)。
// 読んだ戻りは、Googleの行が開いたときに1回だけ取り出す(返す関数)。
function useGoogleReturn(open: () => void): () => GoogleReturn | null {
  const googleReturn = useRef<GoogleReturn | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 読み込み後に1回だけ読む(戻りは外すため、2回目は何もしない)。
  useEffect(() => {
    const { pathname, search } = window.location;
    googleReturn.current = linkGoogleReturnOf(search);
    if (googleReturn.current === null) return;
    createBrowserPageNavigation().replace(
      pathname + withoutGoogleReturn(search),
    );
    open();
  }, []);
  return () => {
    const taken = googleReturn.current;
    googleReturn.current = null;
    return taken;
  };
}
