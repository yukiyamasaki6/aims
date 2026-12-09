import { describe, expect, it } from "vitest";
import { frameHtmlOf, roundPath } from "./routes";

describe("routes", () => {
  describe("frameHtmlOf", () => {
    it("枠の経路から、ビルド成果物のHTMLの名前を導く", () => {
      // Given
      const framePaths = ["/rounds", "/rounds/new", "/rounds/_"];

      // When
      const names = framePaths.map(frameHtmlOf);

      // Then
      expect(names).toEqual([
        "rounds.html",
        "rounds/new.html",
        "rounds/_.html",
      ]);
    });
  });

  describe("roundPath", () => {
    it("履歴から開くときだけ、詳細の経路に遷移元のクエリを付ける", () => {
      // Given
      // When
      const path = roundPath("abc", "history");

      // Then
      expect(path).toBe("/rounds/abc?from=history");
    });

    it("遷移元が無いときと履歴以外のときは、遷移元のクエリを付けない", () => {
      // Given
      // When
      const paths = [roundPath("abc"), roundPath("abc", "home")];

      // Then
      expect(paths).toEqual(["/rounds/abc", "/rounds/abc"]);
    });
  });
});
