// チーム設定の分類とURLのハッシュの対応。表示はハッシュだけから決める。
import {
  TEAM_SETTINGS_GENERAL_HASH,
  TEAM_SETTINGS_HASH,
  TEAM_SETTINGS_MEMBERS_HASH,
} from "@/routes";
import type { HashRouteRules } from "@/shell";

export type TeamSettingsView = "members" | "general";

const HASH_OF_VIEW: Record<TeamSettingsView, string> = {
  members: TEAM_SETTINGS_MEMBERS_HASH,
  general: TEAM_SETTINGS_GENERAL_HASH,
};

// `#team-settings`でも`#team-settings/`で始まるものでもないハッシュは閉じている。存在しない分類は「メンバー」にする。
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
  isItem: () => false,
  rootView: "members",
  depthKey: "teamSettingsDepth",
};
