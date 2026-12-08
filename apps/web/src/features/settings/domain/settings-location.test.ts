import { describe, expect, it } from "vitest";
import {
  CHANGE_EMAIL_HASH,
  DELETE_ACCOUNT_HASH,
  SETTINGS_ACCOUNT_HASH,
  SETTINGS_NOTICES_HASH,
} from "@/routes";
import {
  type SettingsView,
  settingsDepthOf,
  settingsHashOf,
  settingsHistoryStateOf,
  settingsLocationOf,
} from "./settings-location";

describe("settingsLocationOf", () => {
  it.each([
    ["#settings/account", "account"],
    ["#settings/account/email", "email"],
    ["#settings/account/delete-account", "delete-account"],
    ["#settings/notices", "notices"],
  ])("%sは、正規化せずに%sの表示で開く", (hash, view) => {
    // Given
    // When
    const result = settingsLocationOf(hash);

    // Then
    expect(result).toEqual({ view, normalize: false });
  });

  it.each([
    "#settings",
    "#settings/",
    "#settings/unknown",
    "#settings/account/",
    "#settings/account/email/x",
    "#settings/Account",
  ])("%sは、分類「アカウント」として開き、正規化が要る", (hash) => {
    // Given
    // When
    const result = settingsLocationOf(hash);

    // Then
    expect(result).toEqual({ view: "account", normalize: true });
  });

  it.each([
    ["#settingsfoo"],
    ["#settings-x"],
    [""],
    ["#"],
    ["#other"],
    ["#top"],
  ])("%sは、閉じていて、正規化は要らない", (hash) => {
    // Given
    // When
    const result = settingsLocationOf(hash);

    // Then
    expect(result).toEqual({ view: null, normalize: false });
  });
});

describe("settingsHashOf", () => {
  it.each([
    ["account", SETTINGS_ACCOUNT_HASH],
    ["email", CHANGE_EMAIL_HASH],
    ["delete-account", DELETE_ACCOUNT_HASH],
    ["notices", SETTINGS_NOTICES_HASH],
  ] as [SettingsView, string][])(
    "%sの表示のハッシュは、経路表の%sである",
    (view, hash) => {
      // Given
      // When
      const result = settingsHashOf(view);

      // Then
      expect(result).toBe(hash);
      expect(settingsLocationOf(result).view).toBe(view);
    },
  );
});

describe("settingsDepthOf", () => {
  it.each([1, 2, 7])("段数%sの状態から、その段数を読む", (depth) => {
    // Given
    const state = { settingsDepth: depth };

    // When
    const result = settingsDepthOf(state);

    // Then
    expect(result).toBe(depth);
  });

  it.each([
    ["null", null],
    ["オブジェクトでない文字列", "state"],
    ["段数が文字列", { settingsDepth: "2" }],
    ["段数が無い", {}],
  ])("%sの状態は、段数0として読む", (_name, state) => {
    // Given
    // When
    const result = settingsDepthOf(state);

    // Then
    expect(result).toBe(0);
  });
});

describe("settingsHistoryStateOf", () => {
  it("渡した段数を持つ、読み戻せる状態を返す", () => {
    // Given
    // When
    const state = settingsHistoryStateOf(3);

    // Then
    expect(settingsDepthOf(state)).toBe(3);
  });

  it("Next.jsの内部の印を含まない状態を、呼ぶたびに新しく返す", () => {
    // Given
    // When
    const first = settingsHistoryStateOf(1);
    const second = settingsHistoryStateOf(1);

    // Then
    expect(Object.keys(first)).toEqual(["settingsDepth"]);
    expect(first).not.toBe(second);
  });
});
