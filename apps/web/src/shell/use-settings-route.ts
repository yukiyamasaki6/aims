"use client";

import {
  isSettingsItemView,
  type SettingsView,
  settingsHashOf,
  settingsLocationOf,
} from "./settings-location";
import {
  type HashRoute,
  type HashRouteRules,
  useHashRoute,
} from "./use-hash-route";

// 設定パネルの経路の操作。根の表示は、分類「アカウント」。
export type SettingsRoute = HashRoute<SettingsView>;

const SETTINGS_ROUTE: HashRouteRules<SettingsView> = {
  locationOf: settingsLocationOf,
  hashOf: settingsHashOf,
  isItem: isSettingsItemView,
  rootView: "account",
  parentView: "account",
  depthKey: "settingsDepth",
};

// 設定パネルの開閉と表示を、URLのハッシュと履歴から決める。サインイン後の画面の枠(入口)が1つ呼ぶ。
export function useSettingsRoute(): SettingsRoute {
  return useHashRoute(SETTINGS_ROUTE);
}
