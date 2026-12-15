import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { resetIndexedDb } from "./record-storage-test-helpers";
import {
  appliedAll,
  createRecordsHarness,
  failureOf,
  startRecords,
  whenRound,
} from "./round-records-test-helpers";

// 失敗の語彙とmigrationの本文の照合。送信の関数が拒否に使うSQLSTATEは、所有者が全て「捨てる」(1件の要求)・「切り分ける」(複数件の要求)として扱わなければならない(送り直しても結果が変わらず、送信の列が止まるため)。
// 送信の関数は、送信の実装(round-sender.ts)が呼ぶ関数の名前から得て、照合の対象を手で書き写さない。
const LEDGER = import.meta.dirname;
const MIGRATIONS = path.resolve(
  import.meta.dirname,
  "../../../../../supabase/migrations",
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

// 同期の操作の列から外す(送り直さない)SQLSTATE。docs/security.mdの約束した値。
const DISCARDED_CODES = ["PT403", "PT409", "PT422"];

describe("失敗の語彙とmigrationの照合", () => {
  beforeEach(() => {
    resetIndexedDb();
  });

  const names = sendFunctionNames();
  const bodies = functionBodies();
  const codes = [
    ...new Set(names.flatMap((name) => raisedCodes(bodies.get(name) ?? ""))),
  ];

  it("送信の実装が呼ぶ書き込み8種の関数は、全てmigrationに本文がある", () => {
    // Given

    // When
    const missing = names.filter((name) => !bodies.has(name));

    // Then
    expect(names).toHaveLength(8);
    expect(missing).toEqual([]);
  });

  it("送信の関数が拒否に使うSQLSTATEは、1つ以上あり、全て同期の操作の列から外す3種(docs/security.md)に含まれる", () => {
    // Given

    // When
    const outside = codes.filter((code) => !DISCARDED_CODES.includes(code));

    // Then
    expect(codes.length).toBeGreaterThan(0);
    expect(outside).toEqual([]);
  });

  it.each(DISCARDED_CODES.map((code) => [code] as const))(
    "拒否(%s)は、1件の要求では変更を捨て、送り直さない",
    async (code) => {
      // Given
      const harness = createRecordsHarness();
      await startRecords(harness.records);
      const { roundId } = harness.records.create({
        preset: null,
        roundDate: "2026-12-10",
      });
      await harness.send.requested();

      // When
      harness.send.respond(failureOf(code));
      await whenRound(
        harness.records,
        roundId,
        () => !harness.records.hasUnsent(roundId),
      );
      await harness.clock.advanceAsync(120_000);

      // Then
      expect(harness.send.sent()).toEqual([["id-1"]]);
      expect(harness.records.hasUnsent(roundId)).toBe(false);
    },
  );

  it.each(DISCARDED_CODES.map((code) => [code] as const))(
    "拒否(%s)は、複数件の要求では1件ずつに切り分け、拒否された変更だけを捨てる",
    async (code) => {
      // Given
      const harness = createRecordsHarness();
      await startRecords(harness.records);
      harness.send.setAuto(appliedAll);
      const { roundId } = harness.records.create({
        preset: null,
        roundDate: "2026-12-10",
      });
      const { distanceId } = harness.records.addDistance(roundId);
      await harness.records.settled();
      await harness.send.arrived(2);
      harness.send.setAuto(null);
      harness.connectivity.goOffline();
      const first = { distanceId, endNumber: 1, shotNumber: 1 };
      const second = { distanceId, endNumber: 1, shotNumber: 2 };
      const value = (scoreStr: string, scoreInt: number) => ({
        scoreStr,
        scoreInt,
        shooterNumber: 1,
      });
      harness.records.setShot(roundId, first, value("10", 10));
      harness.records.setShot(roundId, second, value("9", 9));
      harness.connectivity.goOnline();
      await harness.send.requested();

      // When
      harness.send.respond(failureOf(code));
      await harness.send.requested();
      harness.send.respond(appliedAll);
      await harness.send.requested();
      harness.send.respond(failureOf(code));
      await whenRound(
        harness.records,
        roundId,
        () => !harness.records.hasUnsent(roundId),
      );

      // Then
      expect(harness.send.sent().slice(2)).toEqual([
        ["id-5", "id-6"],
        ["id-5"],
        ["id-6"],
      ]);
      const view = harness.records.round(roundId);
      expect(
        view.kind === "shown" && view.state.shots.map((shot) => shot.score_str),
      ).toEqual(["10"]);
      expect(harness.records.hasUnsent(roundId)).toBe(false);
    },
  );
});
