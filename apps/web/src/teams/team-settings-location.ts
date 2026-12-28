// チーム設定の表示(分類と項目の画面)とURLのハッシュの対応。表示はハッシュだけから決める。
import {
  TEAM_SETTINGS_GENERAL_HASH,
  TEAM_SETTINGS_HASH,
  TEAM_SETTINGS_MEMBERS_HASH,
  TEAM_SETTINGS_NAME_HASH,
} from "@/routes";
import type { HashRouteRules } from "@/shell";

// 分類「全般」「メンバー」と、「全般」の項目の画面「チーム名」。
export type TeamSettingsView = "general" | "members" | "name";

const HASH_OF_VIEW: Record<TeamSettingsView, string> = {
  members: TEAM_SETTINGS_MEMBERS_HASH,
  general: TEAM_SETTINGS_GENERAL_HASH,
  name: TEAM_SETTINGS_NAME_HASH,
};

// `#team-settings`でも`#team-settings/`で始まるものでもないハッシュは閉じている。存在しない表示は「メンバー」にする。
export const TEAM_SETTINGS_ROUTE: HashRouteRules<TeamSettingsView> = {
  locationOf(hash) {
    if (
      hash !== TEAM_SETTINGS_HASH &&
      !hash.startsWith(`${TEAM_SETTINGS_HASH}/`)
    )
      return { view: null, normalize: false };
    const view = (Object.keys(HASH_OF_VIEW) as TeamSettingsView[]).find(
      (candidate) => HASH_OF_VIEW[candidate] === hash,
    );
    return view === undefined
      ? { view: "members", normalize: true }
      : { view, normalize: false };
  },
  hashOf: (view) => HASH_OF_VIEW[view],
  isItem: (view) => view === "name",
  rootView: "members",
  parentView: "general",
  depthKey: "teamSettingsDepth",
};
