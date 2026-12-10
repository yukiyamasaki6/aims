import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FUNCTION_OWNER } from "./function-owners";

// データベースの権限の表(関数の実行権限の期待値)を読む。行は`('public.<名前>(<引数の型>)', '<ロール>', true|false)`である。
function executableByAuthenticated(): Map<string, boolean> {
  const matrix = fs.readFileSync(
    path.resolve(
      import.meta.dirname,
      "../../../../supabase/tests/rls_matrix.sql",
    ),
    "utf8",
  );
  const rows = matrix.matchAll(
    /\('public\.(\w+)\([^)]*\)', 'authenticated', (true|false)\)/g,
  );
  return new Map([...rows].map(([, name, can]) => [name, can === "true"]));
}

describe("関数の持ち主の表とデータベースの権限の表の照合", () => {
  const expected = executableByAuthenticated();

  it.each(Object.entries(FUNCTION_OWNER))(
    "%s(持ち主：%s)は、端末に公開しない関数のときだけ、サインインした利用者が実行できない",
    (name, owner) => {
      // Given

      // When
      const executable = expected.get(name);

      // Then
      expect(executable).toBe(owner !== "internal");
    },
  );

  it("サインインした利用者が実行できる関数は、全て持ち主の表にある", () => {
    // Given
    const executables = [...expected]
      .filter(([, executable]) => executable)
      .map(([name]) => name);

    // When
    const missing = executables.filter((name) => !(name in FUNCTION_OWNER));

    // Then
    expect(executables.length).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});
