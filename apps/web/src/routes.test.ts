import { describe, expect, it } from "vitest";
import {
  CHANGE_EMAIL_HASH,
  DELETE_ACCOUNT_HASH,
  FRAME_PATHS,
  frameHtmlOf,
  NEW_TEAM_PATH,
  roundPath,
  SETTINGS_ACCOUNT_HASH,
  SETTINGS_HASH,
  shellUrlOf,
  TEAM_FRAME_PATH,
  TEAMS_PATH,
  teamPath,
} from "./routes";

describe("routes", () => {
  describe("shellUrlOf、frameHtmlOf", () => {
    it("枠の経路から、配布用のURLとビルド成果物のHTMLの名前を導く", () => {
      // Given
      const framePaths = ["/rounds", "/rounds/new", "/rounds/_"];

      // When
      const entries = framePaths.map((path) => ({
        url: shellUrlOf(path),
        html: frameHtmlOf(path),
      }));

      // Then
      expect(entries).toEqual([
        { url: "/__shell/rounds", html: "rounds.html" },
        { url: "/__shell/rounds/new", html: "rounds/new.html" },
        { url: "/__shell/rounds/_", html: "rounds/_.html" },
      ]);
    });
  });

  describe("FRAME_PATHS", () => {
    it("ラウンドの4画面とチームの3画面の7件を、重複なく含む", () => {
      // Given
      // When
      const paths = FRAME_PATHS;

      // Then
      expect(paths).toHaveLength(7);
      expect(new Set(paths).size).toBe(7);
      expect(paths).toEqual(
        expect.arrayContaining([
          "/rounds",
          "/rounds/history",
          "/rounds/new",
          "/rounds/_",
          "/teams",
          "/teams/new",
          "/teams/_",
        ]),
      );
    });
  });

  describe("チームの経路", () => {
    it("チームの一覧、チームの追加、チームのIDから作る画面、全チーム共通の枠の経路を持つ", () => {
      // Given

      // When
      const paths = [
        TEAMS_PATH,
        NEW_TEAM_PATH,
        teamPath("abc"),
        TEAM_FRAME_PATH,
      ];

      // Then
      expect(paths).toEqual(["/teams", "/teams/new", "/teams/abc", "/teams/_"]);
    });
  });

  describe("設定パネルのハッシュ", () => {
    it("設定全体と、分類「アカウント」とその項目のハッシュの値を持つ", () => {
      // Given
      // When
      const hashes = [
        SETTINGS_HASH,
        SETTINGS_ACCOUNT_HASH,
        CHANGE_EMAIL_HASH,
        DELETE_ACCOUNT_HASH,
      ];

      // Then
      expect(hashes).toEqual([
        "#settings",
        "#settings/account",
        "#settings/account/email",
        "#settings/account/delete-account",
      ]);
    });
  });

  describe("roundPath", () => {
    it("ラウンドのIDから、詳細の経路を作る", () => {
      // Given
      // When
      const path = roundPath("abc");

      // Then
      expect(path).toBe("/rounds/abc");
    });
  });
});
