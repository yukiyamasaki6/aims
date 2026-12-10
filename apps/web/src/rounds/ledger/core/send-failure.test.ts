import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decideSyncResult } from "./send-failure";

// 失敗の語彙とmigrationの本文の照合。送信の関数が拒否に使うSQLSTATEは、全て「捨てる」に分類されていなければならない(送り直しても結果が変わらず、送信の列が止まるため)。
// 送信の関数は、送信の実装(round-sender.ts)が呼ぶ関数の名前から得て、照合の対象を手で書き写さない。
const LEDGER = path.resolve(import.meta.dirname, "..");
const MIGRATIONS = path.resolve(
  import.meta.dirname,
  "../../../../../../supabase/migrations",
);

function sendFunctionNames(): string[] {
  const sender = readFileSync(path.join(LEDGER, "round-sender.ts"), "utf8");
  return [...sender.matchAll(/database\.rpc\("(\w+)"/g)].map((m) => m[1]);
}

// migrationの全ての関数の本文。`CREATE FUNCTION public.<名前>(…) … AS $tag$ … $tag$;`の本文を名前で引く。
function functionBodies(): Map<string, string> {
  const bodies = new Map<string, string>();
  for (const file of readdirSync(MIGRATIONS).sort()) {
    const sql = readFileSync(path.join(MIGRATIONS, file), "utf8");
    for (const match of sql.matchAll(
      /CREATE FUNCTION public\.(\w+)\([\s\S]*?AS (\$\w*\$)([\s\S]*?)\2;/g,
    )) {
      bodies.set(match[1], match[3]);
    }
  }
  return bodies;
}

function raisedCodes(body: string): string[] {
  return [
    ...new Set(
      [...body.matchAll(/errcode\s*=\s*'(\w+)'/g)].map((match) => match[1]),
    ),
  ];
}

describe("失敗の語彙とmigrationの照合", () => {
  const names = sendFunctionNames();
  const bodies = functionBodies();

  it("送信の実装が呼ぶ書き込み8種の関数は、全てmigrationに本文がある", () => {
    // Given

    // When
    const missing = names.filter((name) => !bodies.has(name));

    // Then
    expect(names).toHaveLength(8);
    expect(missing).toEqual([]);
  });

  it("送信の関数が拒否に使うSQLSTATEは、全て1件の要求では捨て、複数件の要求では切り分ける", () => {
    // Given
    const codes = [
      ...new Set(names.flatMap((name) => raisedCodes(bodies.get(name) ?? ""))),
    ];

    // When
    const single = codes.map((code) => decideSyncResult({ code }, 0, 1).type);
    const batch = codes.map((code) => decideSyncResult({ code }, 0, 2).type);

    // Then
    expect(codes.length).toBeGreaterThan(0);
    expect(single).toEqual(codes.map(() => "discard"));
    expect(batch).toEqual(codes.map(() => "isolate"));
  });
});
