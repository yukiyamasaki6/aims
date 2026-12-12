import { describe, expect, it } from "vitest";
import {
  settingsDepthOf,
  settingsHistoryStateOf,
  settingsLocationOf,
} from "./settings-location";

describe("settingsLocationOf", () => {
  it.each([
    ["#settings/account", "account"],
    ["#settings/account/email", "email"],
    ["#settings/account/delete-account", "delete-account"],
    ["#settings/notices", "notices"],
    ["#settings/legal", "legal"],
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
});
