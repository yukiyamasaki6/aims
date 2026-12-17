import { AccountSettings, useGoogleReturn } from "@/account";
import { ContactSettings } from "@/contact";
import { LegalSettingsLinks } from "@/legal";
import { NoticeList, notices } from "@/notice";
import { SettingsPanel, type SettingsRoute } from "@/shell";

// 設定パネルの入口。表示の中身(分類「アカウント」とその項目の画面、お知らせの一覧、両文書へのリンク、連絡先の操作)を選んで、設定パネルの枠へ渡す。
export function SettingsPanelEntry({ route }: { route: SettingsRoute }) {
  const takeGoogleReturn = useGoogleReturn(route.open);
  return (
    <SettingsPanel view={route.view} onMove={route.move} onClose={route.close}>
      {route.view === "notices" ? (
        <NoticeList notices={notices} />
      ) : route.view === "legal" ? (
        <LegalSettingsLinks />
      ) : route.view === "contact" ? (
        <ContactSettings />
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
