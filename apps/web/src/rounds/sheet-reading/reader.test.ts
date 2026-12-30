import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readSheet } from "./read-sheet";
import attributesData from "./reader-attributes.json";
import { buildEvidence, type Strengths } from "./reader-evidence";
import { readArrows } from "./reader-net";
import weights from "./reader-weights.json";

// 研究側(aims-lab)の評価専用の人工データ(評価セットの24枚)の、保存済みのモデルの出力と、Python の読み。実物の写真ではない。
const dir = path.join(__dirname, "test-data");
const fixture = JSON.parse(
  fs.readFileSync(path.join(dir, "reader-fixture.json"), "utf8"),
);
const bin = fs.readFileSync(path.join(dir, "reader-fixture.bin"));
const floats = new Float32Array(bin.buffer, bin.byteOffset, bin.byteLength / 4);
const ARROW = 144 * 13;
const NUMBER = 312 * 4 * 11;
const arrowsOf = (i: number) => floats.subarray(i * ARROW, (i + 1) * ARROW);
const numbersOf = (i: number) => {
  const start = fixture.count * ARROW + i * NUMBER;
  return floats.subarray(start, start + NUMBER);
};
const strengths = weights.strengths as Strengths;

describe("後段の読み(属性を使わない)", { timeout: 120000 }, () => {
  it("Pythonの読みと、矢の枠の全てで、ほぼ一致する", () => {
    // Given
    const counts = { same: 0, total: 0, competition: 0, ends: 0 };

    // When
    for (let i = 0; i < fixture.count; i++) {
      const ev = buildEvidence(arrowsOf(i), numbersOf(i), strengths);
      const read = readArrows(ev);
      read.forEach((value, slot) => {
        counts.total += 1;
        if (value === fixture.plain[i][slot]) counts.same += 1;
      });
      if (ev.competition === fixture.competition[i]) counts.competition += 1;
      if (ev.ends.join() === fixture.ends[i].join()) counts.ends += 1;
    }

    // Then
    console.log("plain match", counts);
    expect(counts.same / counts.total).toBeGreaterThan(0.999);
    expect(counts.competition).toBe(fixture.count);
    expect(counts.ends).toBe(fixture.count);
  });
});

describe("後段の読み(属性を使う)", { timeout: 300000 }, () => {
  it("Pythonの読みと、矢・種別・弓種・距離・的・日付が一致する", () => {
    // Given
    const count = {
      arrows: 0,
      total: 0,
      format: 0,
      bow: 0,
      distances: 0,
      distanceTotal: 0,
      faces: 0,
      date: 0,
    };
    const formats = ["outdoor", "indoor", "field"];
    const bows = ["recurve", "compound", "barebow"];

    // When
    for (let i = 0; i < fixture.count; i++) {
      const read = readSheet(arrowsOf(i), numbersOf(i));
      for (let slot = 0; slot < 144; slot++) {
        count.total += 1;
        if (read.arrows[slot] === fixture.attributes[i][slot])
          count.arrows += 1;
      }
      if (formats.indexOf(read.format) === fixture.format[i]) count.format += 1;
      if (bows.indexOf(read.bow) === fixture.bow[i]) count.bow += 1;
      for (const unit of read.units) {
        count.distanceTotal += 1;
        if (unit.distance === fixture.distance[i][unit.index])
          count.distances += 1;
        const names = attributesData.candidates[read.format].map((c) => c.name);
        if (names.indexOf(unit.face) === fixture.face[i][unit.index])
          count.faces += 1;
      }
      const expected = fixture.date[i].some((v: number) => v < 0)
        ? null
        : fixture.date[i].join();
      if ((read.date?.join() ?? null) === expected) count.date += 1;
    }

    // Then
    console.log("attributes match", count);
    expect(count.arrows / count.total).toBeGreaterThan(0.999);
    expect(count.format).toBe(fixture.count);
    expect(count.bow / fixture.count).toBeGreaterThan(0.9);
    expect(count.distances / count.distanceTotal).toBeGreaterThan(0.95);
    expect(count.faces / count.distanceTotal).toBeGreaterThan(0.95);
    expect(count.date).toBe(fixture.count);
  });
});
