import { describe, expect, it } from "vitest";
import {
  completionConfirmation,
  firstEmptyCell,
  isSamePointer,
  pointerAfterScore,
  reconcilePointer,
} from "./pointer";
import { distanceOf, fullShots, shotOf } from "./scorecard-test-helpers";

const d1 = distanceOf("d-1", { total_ends: 2, arrows_per_end: 3 });
const d2 = distanceOf("d-2", {
  position_key: "b",
  total_ends: 2,
  arrows_per_end: 3,
});

function cell(distanceId: string, endNumber: number, shotNumber: number) {
  return { distanceId, endNumber, shotNumber };
}

describe("firstEmptyCell", () => {
  it("矢が無ければ、最初の距離のエンド1のマス1を指す", () => {
    expect(firstEmptyCell([d1, d2], [])).toEqual(cell("d-1", 1, 1));
  });

  it("エンドの途中の空のマスを、後ろのエンドに矢があっても指す", () => {
    const shots = [shotOf("d-1", 1, 1), shotOf("d-1", 2, 1)];
    expect(firstEmptyCell([d1], shots)).toEqual(cell("d-1", 1, 2));
  });

  it("最初の距離が全て埋まっていれば、次の距離のエンド1のマス1を指す", () => {
    expect(firstEmptyCell([d1, d2], fullShots(d1))).toEqual(cell("d-2", 1, 1));
  });

  it("全てのマスが埋まっているか、距離が無ければ、何も指さない", () => {
    expect(firstEmptyCell([d1], fullShots(d1))).toBeNull();
    expect(firstEmptyCell([], [])).toBeNull();
  });
});

describe("pointerAfterScore", () => {
  it("空のマスへ書くと、同じエンドの後ろの最初の空のマスを指し、埋まったマスは飛ばす", () => {
    const shots = [shotOf("d-1", 1, 1), shotOf("d-1", 1, 2)];
    expect(pointerAfterScore([d1], shots, cell("d-1", 1, 1), true)).toEqual(
      cell("d-1", 1, 3),
    );
  });

  it("書いたマスより前に空のマスがあっても、前へは戻らない", () => {
    const shots = [shotOf("d-1", 1, 2)];
    expect(pointerAfterScore([d1], shots, cell("d-1", 1, 2), true)).toEqual(
      cell("d-1", 1, 3),
    );
  });

  it("エンドの最後のマスへ書くと、同じ距離の後ろのエンドの最初の空のマスを指す", () => {
    const shots = [shotOf("d-1", 1, 3), shotOf("d-1", 2, 1)];
    expect(pointerAfterScore([d1], shots, cell("d-1", 1, 3), true)).toEqual(
      cell("d-1", 2, 2),
    );
  });

  it("同じ距離の後ろに空きが無ければ、前のエンドや次の距離に空きがあっても何も指さない", () => {
    const shots = fullShots(d1).filter((s) => s.end_number === 2);
    expect(
      pointerAfterScore([d1, d2], shots, cell("d-1", 2, 3), true),
    ).toBeNull();
  });

  it("記録済みのマスを直したときは、後ろに空きがあっても同じマスを指す", () => {
    const shots = [shotOf("d-1", 1, 1)];
    expect(pointerAfterScore([d1], shots, cell("d-1", 1, 1), false)).toEqual(
      cell("d-1", 1, 1),
    );
  });

  it("距離が無ければ何も指さない", () => {
    expect(pointerAfterScore([], [], cell("d-1", 1, 1), true)).toBeNull();
  });
});

describe("reconcilePointer", () => {
  it("何も指していなければ、何も指さない", () => {
    expect(reconcilePointer([d1], null)).toBeNull();
  });

  it("エンド数と射数/エンドの最後のマスは指したままにし、その外は何も指さない", () => {
    const last = cell("d-1", 2, 3);
    expect(reconcilePointer([d1], last)).toBe(last);
    expect(reconcilePointer([d1], cell("d-1", 3, 1))).toBeNull();
    expect(reconcilePointer([d1], cell("d-1", 1, 4))).toBeNull();
  });

  it("距離が無くなったら何も指さない", () => {
    expect(reconcilePointer([d2], cell("d-1", 1, 1))).toBeNull();
  });
});

describe("isSamePointer", () => {
  it("マスが一致するときだけ同じで、距離・エンド・番号のどれかが違えば違う", () => {
    const base = cell("d-1", 1, 1);
    expect(isSamePointer(base, cell("d-1", 1, 1))).toBe(true);
    expect(isSamePointer(base, cell("d-2", 1, 1))).toBe(false);
    expect(isSamePointer(base, cell("d-1", 2, 1))).toBe(false);
    expect(isSamePointer(base, cell("d-1", 1, 2))).toBe(false);
  });

  it("何も指していないものどうしは同じで、指しているものとは違う", () => {
    expect(isSamePointer(null, null)).toBe(true);
    expect(isSamePointer(null, cell("d-1", 1, 1))).toBe(false);
    expect(isSamePointer(cell("d-1", 1, 1), null)).toBe(false);
  });
});

describe("completionConfirmation", () => {
  it("空のマスが1つでもあれば未入力の旨を返し、全てのマスが埋まっていればnullを返す", () => {
    expect(completionConfirmation([d1], [shotOf("d-1", 1, 1)])).toBe(
      "unfilledCells",
    );
    expect(completionConfirmation([d1], fullShots(d1))).toBeNull();
  });

  it("距離が無ければ記録がない旨を返す", () => {
    expect(completionConfirmation([], [])).toBe("noRecords");
  });
});
