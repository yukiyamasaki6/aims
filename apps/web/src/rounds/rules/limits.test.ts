import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ARROW_COUNT_MAX,
  BOW_TYPE_OPTIONS,
  CATEGORY_OPTIONS,
  DISTANCE_LIMITS,
  FORMAT_OPTIONS,
  NAME_MAX_LENGTH,
  SHOOTER_NUMBERS,
  WEATHER_OPTIONS,
  WIND_OPTIONS,
} from ".";

// サーバーの定義の本文。上限は、表の制約、サーバーの手続き、端末の3か所に同じ値で持つ。端末の値をmigrationの本文と照合し、片方だけを直すと止まるようにする。
const MIGRATIONS = path.resolve(
  import.meta.dirname,
  "../../../../../supabase/migrations",
);
const roundsSql = readFileSync(
  path.join(MIGRATIONS, "20261211100004_rounds.sql"),
  "utf8",
);
const roundOwnersSql = readFileSync(
  path.join(MIGRATIONS, "20261211100005_round_owners.sql"),
  "utf8",
);
const presetsSql = readFileSync(
  path.join(MIGRATIONS, "20261211100006_preset_rounds.sql"),
  "utf8",
);
const roundCategorySql = readFileSync(
  path.join(MIGRATIONS, "20261223100001_round_category.sql"),
  "utf8",
);
const aggregateInputSql = readFileSync(
  path.join(MIGRATIONS, "20261218100001_aggregate_input.sql"),
  "utf8",
);

// 本文から、パターンの1つ目の捕獲を全て取り出す。照合の対象が本文から消えたことも見つけるため、件数も確かめる。
function capturesOf(sql: string, pattern: RegExp): string[] {
  return [...sql.matchAll(pattern)].map((match) => match[1]);
}

// `IN ('a', 'b')`の並びを値の配列にする。
function listOf(captured: string): string[] {
  return captured.split(",").map((value) => value.trim().replace(/'/g, ""));
}

describe("値の上限とmigrationの本文の照合", () => {
  it("名前の上限は、ラウンドとプリセットの表の制約、ラウンドの作成と更新の手続きの値と同じである", () => {
    // Given
    const tableLimits = [
      ...capturesOf(
        roundsSql,
        /CONSTRAINT rounds_name_length CHECK \(char_length\(name\) <= (\d+)\)/g,
      ),
      ...capturesOf(
        presetsSql,
        /CONSTRAINT preset_rounds_name_length CHECK \(char_length\(name\) <= (\d+)\)/g,
      ),
    ];
    const procedureLimits = [
      ...capturesOf(roundsSql, /char_length\(p_name\) > (\d+)/g),
      ...capturesOf(roundsSql, /char_length\(p_changes ->> 'name'\) > (\d+)/g),
    ];

    // When
    const values = [...tableLimits, ...procedureLimits].map(Number);

    // Then
    expect(tableLimits).toHaveLength(2);
    expect(procedureLimits).toHaveLength(2);
    expect(new Set(values)).toEqual(new Set([NAME_MAX_LENGTH]));
  });

  it.each([
    [
      "距離(m)",
      "distance",
      /\(distance <= (\d+)\)\)/g,
      DISTANCE_LIMITS.distance,
    ],
    [
      "総エンド数",
      "total_ends",
      /\(total_ends <= (\d+)\)/g,
      DISTANCE_LIMITS.totalEnds,
    ],
    [
      "射数/エンド",
      "arrows_per_end",
      /\(arrows_per_end <= (\d+)\)/g,
      DISTANCE_LIMITS.arrowsPerEnd,
    ],
  ] as const)(
    "%sの上限は、距離とプリセットの距離の表の制約の値と同じである",
    (_label, _column, pattern, limit) => {
      // Given

      // When
      const values = [
        ...capturesOf(roundsSql, pattern),
        ...capturesOf(presetsSql, pattern),
      ].map(Number);

      // Then
      expect(values).toEqual([limit, limit]);
    },
  );

  it("距離の上限は、サーバーの手続きが使う判定(distance_config_over_limit)の値と同じである", () => {
    // Given
    const pattern =
      /select p_distance > (\d+) or p_total_ends > (\d+) or p_arrows_per_end > (\d+);/g;

    // When
    const matches = [...roundsSql.matchAll(pattern)];

    // Then
    expect(matches).toHaveLength(1);
    expect(matches[0].slice(1).map(Number)).toEqual([
      DISTANCE_LIMITS.distance,
      DISTANCE_LIMITS.totalEnds,
      DISTANCE_LIMITS.arrowsPerEnd,
    ]);
  });

  it("近射の射数の上限は、ラウンドの表の制約とラウンドの更新の手続きの値と同じである", () => {
    // Given
    const tableLimits = capturesOf(
      aggregateInputSql,
      /CHECK \(\(arrow_count >= 0\) AND \(arrow_count <= (\d+)\)\)/g,
    );
    const procedureLimits = capturesOf(
      aggregateInputSql,
      /\(p_changes #>> '\{arrow_count\}'\)::numeric > (\d+)/g,
    );

    // When
    const values = [...tableLimits, ...procedureLimits].map(Number);

    // Then
    expect(tableLimits).toHaveLength(1);
    expect(procedureLimits).toHaveLength(1);
    expect(new Set(values)).toEqual(new Set([ARROW_COUNT_MAX]));
    expect(ARROW_COUNT_MAX).toBe(720);
  });

  it("距離・総エンド数・射数/エンドの下限は、表の制約でも1である(端末は1以上の整数を有効にする)", () => {
    // Given
    const pattern =
      /CONSTRAINT (?:preset_)?distances_\w+_positive CHECK \(.*?(\w+) >= (\d+)\)/g;

    // When
    const lowers = [roundsSql, presetsSql].flatMap((sql) =>
      [...sql.matchAll(pattern)].map((match) => [match[1], Number(match[2])]),
    );

    // Then
    expect(lowers).toHaveLength(6);
    expect(new Set(lowers.map(([, value]) => value))).toEqual(new Set([1]));
  });

  it("種別と弓種の選択肢は、ラウンドとプリセットの表の制約の値と同じ並びである", () => {
    // Given

    // When
    const formats = [
      ...capturesOf(
        roundsSql,
        /rounds_format_check CHECK \(format IN \(([^)]*)\)\)/g,
      ),
      ...capturesOf(
        presetsSql,
        /preset_rounds_format_check CHECK \(format IN \(([^)]*)\)\)/g,
      ),
    ].map(listOf);
    const bowTypes = [
      ...capturesOf(
        roundsSql,
        /rounds_bow_type_check CHECK \(bow_type IN \(([^)]*)\)\)/g,
      ),
      ...capturesOf(
        presetsSql,
        /preset_rounds_bow_type_check CHECK \(bow_type IN \(([^)]*)\)\)/g,
      ),
    ].map(listOf);

    // Then
    expect(formats).toEqual([[...FORMAT_OPTIONS], [...FORMAT_OPTIONS]]);
    expect(bowTypes).toEqual([[...BOW_TYPE_OPTIONS], [...BOW_TYPE_OPTIONS]]);
  });

  it.each([
    ["区分", "category", CATEGORY_OPTIONS, ["practice", "match"]],
    [
      "天気",
      "weather",
      WEATHER_OPTIONS,
      ["sunny", "cloudy", "light_rain", "rain", "snow"],
    ],
    ["風", "wind", WIND_OPTIONS, ["calm", "weak", "medium", "strong"]],
  ] as const)(
    "%sの選択肢は、ラウンドと履歴の表の制約の値と同じ並びである(履歴の表はNULLを許す)",
    (_label, column, options, vocabulary) => {
      // Given
      const roundsPattern = new RegExp(
        `CHECK \\(${column} IN \\(([^)]*)\\)\\)`,
        "g",
      );
      const eventsPattern = new RegExp(
        `CHECK \\(${column} IS NULL OR ${column} IN \\(([^)]*)\\)\\)`,
        "g",
      );

      // When
      const lists = [
        ...capturesOf(roundCategorySql, roundsPattern),
        ...capturesOf(roundCategorySql, eventsPattern),
      ].map(listOf);

      // Then
      expect([...options]).toEqual([...vocabulary]);
      expect(lists).toEqual([[...options], [...options]]);
    },
  );

  it("射手の番号は、矢と所有者の表の制約の範囲(下限から上限まで)を全て並べたものである", () => {
    // Given
    const pattern =
      /shooter_number_range CHECK \(\(shooter_number >= (\d+)\) AND \(shooter_number <= (\d+)\)\)/g;

    // When
    const ranges = [roundsSql, roundOwnersSql].flatMap((sql) =>
      [...sql.matchAll(pattern)].map((match) => [
        Number(match[1]),
        Number(match[2]),
      ]),
    );

    // Then
    expect(ranges.length).toBeGreaterThanOrEqual(3);
    for (const [min, max] of ranges) {
      expect(SHOOTER_NUMBERS).toEqual(
        Array.from({ length: max - min + 1 }, (_, i) => min + i),
      );
    }
  });
});
