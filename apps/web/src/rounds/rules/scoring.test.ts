import { describe, expect, it } from "vitest";
import {
  type Distance,
  distanceSubtotal,
  endScores,
  endSubtotal,
  isSameCondition,
  type ScoringTargetFace,
  type Shot,
  scoreDistribution,
  scoreKeysFor,
  scoreStatistics,
  selectedDistances,
  selectedNumbers,
  summarizeDistance,
  summarizeRound,
  toggleDistance,
  toggleNumber,
  trendStatistics,
} from ".";

// 公開の契約(的の型)から、採点に使うリングの型を得る。
type ScoringRing =
  ScoringTargetFace["target_face_spots"][number]["target_face_rings"][number];

function ring(
  scoreStr: string,
  scoreInt: number,
  zIndex: number,
  color: string,
): ScoringRing {
  return { score_str: scoreStr, score_int: scoreInt, z_index: zIndex, color };
}

function face(id: string, rings: ScoringRing[]): ScoringTargetFace {
  return { id, target_face_spots: [{ target_face_rings: rings }] };
}

// Xのある10点的（リングは中心側から並べていない）。
const faceX = face("face-x", [
  ring("9", 9, 8, "#FFF200"),
  ring("X", 10, 10, "#FFF201"),
  ring("10", 10, 9, "#FFF202"),
  ring("8", 8, 7, "#ED1C24"),
]);

// Xの無い6点的。
const faceNoX = face("face-no-x", [
  ring("5", 5, 5, "#0066B3"),
  ring("6", 6, 6, "#FFF200"),
  ring("4", 4, 4, "#231F20"),
]);

function distance(
  id: string,
  positionKey: string,
  targetFaceId: string,
): Distance {
  return {
    id,
    position_key: positionKey,
    distance: 30,
    total_ends: 6,
    arrows_per_end: 6,
    target_face_id: targetFaceId,
    is_marked: true,
    mode: "shots",
    total: null,
  };
}

function shot(
  distanceId: string,
  scoreStr: string,
  scoreInt: number,
  overrides: Partial<Shot> = {},
): Shot {
  return {
    distance_id: distanceId,
    end_number: 1,
    score_str: scoreStr,
    score_int: scoreInt,
    shot_number: 1,
    shooter_number: 1,
    x: null,
    y: null,
    ...overrides,
  };
}

describe("scoreKeysFor", () => {
  describe("的にリングがある場合", () => {
    it("中心側のリングから並べ、末尾にMを加える", () => {
      // Given

      // When
      const keys = scoreKeysFor(faceX);

      // Then
      expect(keys).toEqual([
        { scoreStr: "X", scoreInt: 10, color: "#FFF201" },
        { scoreStr: "10", scoreInt: 10, color: "#FFF202" },
        { scoreStr: "9", scoreInt: 9, color: "#FFF200" },
        { scoreStr: "8", scoreInt: 8, color: "#ED1C24" },
        { scoreStr: "M", scoreInt: 0, color: expect.any(String) },
      ]);
    });
  });

  describe("的にリングが無い場合", () => {
    it("的が見つからない・スポットが無い場合はMだけを返す", () => {
      // Given

      // When
      const faces = [undefined, { id: "face-blank", target_face_spots: [] }];
      const results = faces.map((f) => scoreKeysFor(f));

      // Then
      expect(results).toEqual([
        [{ scoreStr: "M", scoreInt: 0, color: expect.any(String) }],
        [{ scoreStr: "M", scoreInt: 0, color: expect.any(String) }],
      ]);
      // Mの配色は、的によらず同じである。
      expect(results[0]).toEqual(scoreKeysFor(faceX).slice(-1));
    });
  });
});

describe("summarizeDistance", () => {
  const arrowDistance = distance("d-1", "a", "face-x");

  describe("Xのある的の場合", () => {
    it("最高点数はXを含む実点数で、X数は種別で数え、合計と平均にはその距離の記録だけを含め、Mは0点の1本として平均に数える", () => {
      // Given

      // When
      const shots = [
        shot("d-1", "X", 10),
        shot("d-1", "10", 10),
        shot("d-1", "9", 9),
        shot("d-1", "M", 0),
        shot("d-2", "X", 10),
      ];
      const summary = summarizeDistance(arrowDistance, faceX, shots);

      // Then
      expect(summary).toEqual({
        total: 29,
        average: 29 / 4,
        topScores: {
          firstLabel: "10",
          firstCount: 2,
          secondLabel: "X",
          secondCount: 1,
        },
      });
    });

    it("Xでないリングが1つあれば集計し、Xだけの的では集計しない", () => {
      // Given

      // When
      const xAnd10 = face("face-x10", [
        ring("X", 10, 2, "#FFF200"),
        ring("10", 10, 1, "#FFF200"),
      ]);
      const xOnly = face("face-x-only", [ring("X", 10, 1, "#FFF200")]);
      const results = [xAnd10, xOnly].map(
        (f) => summarizeDistance(arrowDistance, f, []).topScores,
      );

      // Then
      expect(results).toEqual([
        { firstLabel: "10", firstCount: 0, secondLabel: "X", secondCount: 0 },
        null,
      ]);
    });
  });

  describe("Xの無い的の場合", () => {
    it("最高点数と次点数を実点数で数える", () => {
      // Given

      // When
      const shots = [
        shot("d-1", "6", 6),
        shot("d-1", "5", 5),
        shot("d-1", "5", 5),
        shot("d-1", "4", 4),
        shot("d-1", "M", 0),
      ];
      const summary = summarizeDistance(arrowDistance, faceNoX, shots);

      // Then
      expect(summary).toEqual({
        total: 20,
        average: 4,
        topScores: {
          firstLabel: "6",
          firstCount: 1,
          secondLabel: "5",
          secondCount: 2,
        },
      });
    });

    it("リングが2つあれば集計し、1つだけの的では集計しない", () => {
      // Given

      // When
      const twoRings = face("face-two", [
        ring("6", 6, 2, "#FFF200"),
        ring("5", 5, 1, "#0066B3"),
      ]);
      const oneRing = face("face-one", [ring("6", 6, 1, "#FFF200")]);
      const results = [twoRings, oneRing].map(
        (f) => summarizeDistance(arrowDistance, f, []).topScores,
      );

      // Then
      expect(results).toEqual([
        { firstLabel: "6", firstCount: 0, secondLabel: "5", secondCount: 0 },
        null,
      ]);
    });
  });

  describe("記録が無い場合", () => {
    it("合計・本数はいずれも0になり、平均は持たない", () => {
      // Given

      // When
      const summary = summarizeDistance(arrowDistance, faceX, []);

      // Then
      expect(summary).toEqual({
        total: 0,
        average: null,
        topScores: {
          firstLabel: "10",
          firstCount: 0,
          secondLabel: "X",
          secondCount: 0,
        },
      });
    });
  });

  describe("的にリングが無い場合", () => {
    it("合計だけを求め、最高点数などは集計しない", () => {
      // Given

      // When
      const shots = [shot("d-1", "10", 10)];
      const faces = [undefined, { id: "face-blank", target_face_spots: [] }];
      const results = faces.map((f) =>
        summarizeDistance(arrowDistance, f, shots),
      );

      // Then
      expect(results).toEqual([
        { total: 10, average: 10, topScores: null },
        { total: 10, average: 10, topScores: null },
      ]);
    });
  });

  describe("小計入力の距離の場合", () => {
    it("小計300の6エンド×6射の距離は、合計300、平均の分母36で、最高点数などは集計しない", () => {
      // Given

      // When
      const totalDistance: Distance = {
        ...distance("d-total", "a", "face-x"),
        mode: "total",
        total: 300,
      };
      const summary = summarizeDistance(totalDistance, faceX, []);

      // Then
      expect(summary).toEqual({
        total: 300,
        average: 300 / 36,
        topScores: null,
      });
    });

    it("未入力の距離は、合計0で、平均を持たない", () => {
      // Given

      // When
      const unentered: Distance = {
        ...distance("d-total", "a", "face-x"),
        mode: "total",
        total: null,
      };
      const summary = summarizeDistance(unentered, faceX, []);

      // Then
      expect(summary).toEqual({ total: 0, average: null, topScores: null });
    });
  });
});

describe("summarizeRound", () => {
  describe("全ての距離で的の点数構成が一致する場合", () => {
    it("全ての距離の記録をまとめて集計し、平均は全距離の合計を全距離の入力済みの本数で割る", () => {
      // Given

      // When
      const distances = [
        distance("d-1", "a", "face-x"),
        distance("d-2", "b", "face-x"),
      ];
      const shots = [
        shot("d-1", "X", 10),
        shot("d-2", "10", 10),
        shot("d-2", "9", 9),
      ];
      const summary = summarizeRound(distances, [faceX, faceNoX], shots);

      // Then
      expect(summary).toEqual({
        total: 29,
        average: 29 / 3,
        topScores: {
          firstLabel: "10",
          firstCount: 2,
          secondLabel: "X",
          secondCount: 1,
        },
      });
    });

    it("的が異なっていても、X有無・最高点数・次点数が一致すれば集計する", () => {
      // Given

      // When
      const otherNoX = face("face-no-x-2", [
        ring("6", 6, 2, "#000000"),
        ring("5", 5, 1, "#000000"),
      ]);
      const distances = [
        distance("d-1", "a", "face-no-x"),
        distance("d-2", "b", "face-no-x-2"),
      ];
      const summary = summarizeRound(
        distances,
        [faceNoX, otherNoX],
        [shot("d-2", "6", 6)],
      );

      // Then
      expect(summary.topScores).toEqual({
        firstLabel: "6",
        firstCount: 1,
        secondLabel: "5",
        secondCount: 0,
      });
    });
  });

  describe("距離間で的の点数構成が異なる場合", () => {
    it("X有無・最高点数・次点数のいずれかが異なれば、合計だけを求める", () => {
      // Given

      // When
      const xWith9Top = face("face-x9", [
        ring("X", 9, 2, "#FFF200"),
        ring("9", 9, 1, "#FFF200"),
      ]);
      const faceNoX4 = face("face-no-x-4", [
        ring("6", 6, 2, "#FFF200"),
        ring("4", 4, 1, "#231F20"),
      ]);
      const faces = [faceX, faceNoX, xWith9Top, faceNoX4];
      const cases = [
        ["face-x", "face-no-x"],
        ["face-x", "face-x9"],
        ["face-no-x", "face-no-x-4"],
      ];
      const shots = [shot("d-1", "X", 10)];
      const results = cases.map(([first, second]) =>
        summarizeRound(
          [distance("d-1", "a", first), distance("d-2", "b", second)],
          faces,
          shots,
        ),
      );

      // Then
      expect(results).toEqual([
        { total: 10, average: 10, topScores: null },
        { total: 10, average: 10, topScores: null },
        { total: 10, average: 10, topScores: null },
      ]);
    });

    it("最高点数などを集計しない場合も、平均は全距離の合計を全距離の入力済みの本数で割る", () => {
      // Given

      // When
      const summary = summarizeRound(
        [distance("d-1", "a", "face-x"), distance("d-2", "b", "face-no-x")],
        [faceX, faceNoX],
        [shot("d-1", "X", 10), shot("d-1", "M", 0), shot("d-2", "6", 6)],
      );

      // Then
      expect(summary).toEqual({ total: 16, average: 16 / 3, topScores: null });
    });

    it("集計できない的の距離が含まれる場合は、合計だけを求める", () => {
      // Given

      // When
      const cases = [
        ["face-unknown", "face-x"],
        ["face-x", "face-unknown"],
      ];
      const results = cases.map(([first, second]) =>
        summarizeRound(
          [distance("d-1", "a", first), distance("d-2", "b", second)],
          [faceX],
          [shot("d-1", "10", 10)],
        ),
      );

      // Then
      expect(results).toEqual([
        { total: 10, average: 10, topScores: null },
        { total: 10, average: 10, topScores: null },
      ]);
    });
  });

  describe("距離が無い場合", () => {
    it("合計0で、平均を持たず、最高点数などは集計しない", () => {
      // Given

      // When
      const summary = summarizeRound([], [faceX], []);

      // Then
      expect(summary).toEqual({ total: 0, average: null, topScores: null });
    });
  });

  describe("小計入力の距離がある場合", () => {
    it("合計は矢の和と小計の和、平均の分母は矢の本数と小計入力の距離の総エンド数×射数/エンドの和で、最高点数などは集計しない", () => {
      // Given
      // 素点入力の距離に、10点25本とM5本(和250、30本)を記録する。
      const shots = Array.from({ length: 30 }, (_, i) =>
        i < 25
          ? shot("d-shots", "10", 10, {
              end_number: Math.floor(i / 6) + 1,
              shot_number: (i % 6) + 1,
            })
          : shot("d-shots", "M", 0, {
              end_number: Math.floor(i / 6) + 1,
              shot_number: (i % 6) + 1,
            }),
      );
      const distances: Distance[] = [
        distance("d-shots", "a", "face-x"),
        { ...distance("d-total", "b", "face-x"), mode: "total", total: 300 },
      ];

      // When
      const summary = summarizeRound(distances, [faceX], shots);

      // Then
      expect(summary).toEqual({
        total: 550,
        average: 550 / 66,
        topScores: null,
      });
    });

    it("未入力の小計入力の距離と矢の無い距離だけなら、合計0で、平均を持たない", () => {
      // Given

      // When
      const distances: Distance[] = [
        { ...distance("d-total", "a", "face-x"), mode: "total", total: null },
        distance("d-shots", "b", "face-x"),
      ];
      const summary = summarizeRound(distances, [faceX], []);

      // Then
      expect(summary).toEqual({ total: 0, average: null, topScores: null });
    });
  });
});

describe("endSubtotal", () => {
  it("エンドの記録の点数を合計し、Mは0点として数える", () => {
    // Given

    // When
    const endShots = [
      shot("d-1", "X", 10),
      shot("d-1", "9", 9),
      shot("d-1", "M", 0),
    ];
    const subtotal = endSubtotal(endShots);

    // Then
    expect(subtotal).toBe(19);
  });

  it("1本以上記録があれば全てMでも0を返し、記録が無ければ小計を持たない", () => {
    // Given

    // When
    const results = [[shot("d-1", "M", 0)], []].map((s) => endSubtotal(s));

    // Then
    expect(results).toEqual([0, null]);
  });
});

describe("distanceSubtotal", () => {
  it("小計300の距離は300、未入力の小計入力の距離は0、素点の和50の距離は50になる", () => {
    // Given

    // When
    const subtotals = [
      distanceSubtotal(300, []),
      distanceSubtotal(null, []),
      distanceSubtotal(null, [10, 10, 10, 10, 10, 0]),
    ];

    // Then
    expect(subtotals).toEqual([300, 0, 50]);
  });
});

describe("isSameCondition", () => {
  const base = distance("d-1", "a", "face-x");
  const other = distance("d-2", "b", "face-x");

  it("的・距離・Marked/Unmarkedが同じ距離は、エンドの構成が違っても同じ条件である", () => {
    // Given
    const differentEnds = { ...other, total_ends: 12, arrows_per_end: 3 };

    // When
    const same = isSameCondition(base, differentEnds);

    // Then
    expect(same).toBe(true);
  });

  it.each([
    ["的", { target_face_id: "face-no-x" }],
    ["距離", { distance: 50 }],
    ["Marked/Unmarked", { is_marked: false }],
  ])("%sだけが違う距離は、同じ条件でない", (_label, difference) => {
    // Given
    const changed = { ...other, ...difference };

    // When
    const same = isSameCondition(base, changed);

    // Then
    expect(same).toBe(false);
  });

  it("距離(m)を決めていない距離は、自身とだけ同じ条件である", () => {
    // Given
    const unknown = { distance: null, is_marked: false };
    const first = { ...base, ...unknown };

    // When
    const results = [
      isSameCondition(first, first),
      isSameCondition(first, { ...other, ...unknown }),
    ];

    // Then
    expect(results).toEqual([true, false]);
  });
});

describe("selectedDistances", () => {
  // 射つ順はd-1、d-2、d-3。d-2だけ条件が違う。
  const distances = [
    distance("d-3", "c", "face-x"),
    distance("d-2", "b", "face-no-x"),
    distance("d-1", "a", "face-x"),
  ];

  it.each([
    ["何も選んでいなければ、先頭の距離", [], ["d-1"]],
    ["選んだ距離が残っていなければ、先頭の距離", ["gone"], ["d-1"]],
    ["同じ条件の選択は、射つ順で全て", ["d-3", "d-1"], ["d-1", "d-3"]],
    ["無くなった距離は除いたもの", ["gone", "d-3"], ["d-3"]],
    [
      "条件が揃わなければ、射つ順で最初の距離と同じ条件のもの",
      ["d-3", "d-2"],
      ["d-2"],
    ],
  ])("%sを返す", (_label, chosen, expected) => {
    // Given

    // When
    const selected = selectedDistances(distances, chosen);

    // Then
    expect(selected.map((d) => d.id)).toEqual(expected);
  });

  it("距離が無ければ、何も返さない", () => {
    // Given

    // When
    const selected = selectedDistances([], ["d-1"]);

    // Then
    expect(selected).toEqual([]);
  });
});

describe("toggleDistance", () => {
  const first = distance("d-1", "a", "face-x");
  const second = distance("d-2", "b", "face-x");
  const different = distance("d-3", "c", "face-no-x");

  it.each([
    ["同じ条件の距離を押すと、足す", [first], second, ["d-1", "d-2"]],
    ["選んでいる距離を押すと、外す", [first, second], first, ["d-2"]],
    ["最後の1つを押しても、外さない", [first], first, ["d-1"]],
    [
      "条件が違う距離を押すと、その距離だけにする",
      [first, second],
      different,
      ["d-3"],
    ],
  ])("%s", (_label, selected, pressed, expected) => {
    // Given

    // When
    const ids = toggleDistance(selected, pressed);

    // Then
    expect(ids).toEqual(expected);
  });
});

describe("selectedNumbers", () => {
  it.each([
    ["対象の最大までを小さい順に返す", [5, 3, 1], 3, [1, 3]],
    ["1つも無ければ空(全)を返す", [5], 3, []],
  ])("選んだ番号のうち、%s", (_label, chosen, max, expected) => {
    // Given

    // When
    const numbers = selectedNumbers(chosen, max);

    // Then
    expect(numbers).toEqual(expected);
  });
});

describe("toggleNumber", () => {
  it.each([
    ["選んでいない番号を押すと、足す", [1], 2, [1, 2]],
    ["選んでいる番号を押すと、外す", [1, 2], 1, [2]],
    ["最後の番号を押すと、空(全)になる", [1], 1, []],
  ])("%s", (_label, selected, pressed, expected) => {
    // Given

    // When
    const numbers = toggleNumber(selected, pressed);

    // Then
    expect(numbers).toEqual(expected);
  });
});

describe("scoreDistribution", () => {
  it("テンキーと同じ順の全ての点数の本数を、Xと10を分けて数え、0本の点数も持つ", () => {
    // Given
    const shots = [
      shot("d-1", "X", 10),
      shot("d-2", "10", 10),
      shot("d-1", "8", 8),
      shot("d-1", "8", 8),
      shot("d-1", "M", 0),
    ];

    // When
    const { rows, total } = scoreDistribution(faceX, shots);

    // Then
    expect(rows.map((r) => [r.scoreStr, r.count])).toEqual([
      ["X", 1],
      ["10", 1],
      ["9", 0],
      ["8", 2],
      ["M", 1],
    ]);
    expect(total).toBe(5);
  });

  it("矢が無ければ、合計は0である", () => {
    // Given

    // When
    const { total } = scoreDistribution(faceX, []);

    // Then
    expect(total).toBe(0);
  });
});

describe("scoreStatistics", () => {
  it("本数で重みを付けた平均と母標準偏差を返し、Xは10点、Mは0点として数える", () => {
    // Given
    const { rows } = scoreDistribution(faceX, [
      shot("d-1", "X", 10),
      shot("d-1", "10", 10),
      shot("d-1", "M", 0),
      shot("d-1", "M", 0),
    ]);

    // When
    const statistics = scoreStatistics(rows);

    // Then
    expect(statistics).toEqual({ average: 5, deviation: 5 });
  });

  it("矢が無ければ、平均も標準偏差も無い", () => {
    // Given

    // When
    const statistics = scoreStatistics(scoreDistribution(faceX, []).rows);

    // Then
    expect(statistics).toEqual({ average: null, deviation: null });
  });
});

describe("endScores", () => {
  const distances = [
    { id: "d-2", total_ends: 2 },
    { id: "d-1", total_ends: 3 },
  ];
  const at = (
    distanceId: string,
    end: number,
    number: number,
    scoreStr: string,
    scoreInt: number,
    shooter = 1,
  ): Shot => ({
    ...shot(distanceId, scoreStr, scoreInt),
    end_number: end,
    shot_number: number,
    shooter_number: shooter,
  });
  const shots = [
    at("d-2", 1, 1, "X", 10),
    at("d-2", 1, 2, "M", 0),
    at("d-2", 1, 3, "8", 8, 2),
    at("d-1", 2, 1, "9", 9, 2),
    at("d-1", 3, 2, "7", 7),
    at("other", 1, 1, "6", 6),
  ];
  const all = { shooter: null, endNumbers: [], shotNumbers: [] };
  const rows = (result: ReturnType<typeof endScores>) =>
    result.map((e) => [e.distanceId, e.end, e.count, e.sum]);

  it("渡した距離の順、距離の中はエンドの順に、数える矢の本数と点数の和を返し、矢の無いエンドも残す", () => {
    // Given

    // When
    const result = endScores(distances, shots, all);

    // Then
    expect(rows(result)).toEqual([
      ["d-2", 1, 3, 18],
      ["d-2", 2, 0, 0],
      ["d-1", 1, 0, 0],
      ["d-1", 2, 1, 9],
      ["d-1", 3, 1, 7],
    ]);
  });

  it.each([
    [
      "エンドの絞り込みは、並べるエンドを減らし、距離に無い番号は並べない",
      { endNumbers: [1, 3] },
      [
        ["d-2", 1, 3, 18],
        ["d-1", 1, 0, 0],
        ["d-1", 3, 1, 7],
      ],
    ],
    [
      "射順の絞り込みは、エンドを残して数える矢を減らす",
      { shotNumbers: [2, 3] },
      [
        ["d-2", 1, 2, 8],
        ["d-2", 2, 0, 0],
        ["d-1", 1, 0, 0],
        ["d-1", 2, 0, 0],
        ["d-1", 3, 1, 7],
      ],
    ],
    [
      "射手の絞り込みは、エンドを残して数える矢を減らす",
      { shooter: 2 },
      [
        ["d-2", 1, 1, 8],
        ["d-2", 2, 0, 0],
        ["d-1", 1, 0, 0],
        ["d-1", 2, 1, 9],
        ["d-1", 3, 0, 0],
      ],
    ],
    [
      "エンドと射順と射手の絞り込みは、全てに当てはまる矢だけを数える",
      { shooter: 1, endNumbers: [1], shotNumbers: [1] },
      [
        ["d-2", 1, 1, 10],
        ["d-1", 1, 0, 0],
      ],
    ],
  ])("%s", (_label, filter, expected) => {
    // Given

    // When
    const result = endScores(distances, shots, { ...all, ...filter });

    // Then
    expect(rows(result)).toEqual(expected);
  });
});

describe("trendStatistics", () => {
  it.each([
    ["複数の値", [18, 9, 18, 9], { max: 18, min: 9, deviation: 4.5 }],
    ["値が1つ", [9], { max: 9, min: 9, deviation: 0 }],
    ["値が無い", [], { max: null, min: null, deviation: null }],
  ])("%sなら、最高、最低、母標準偏差を返す", (_label, values, expected) => {
    // Given

    // When
    const statistics = trendStatistics(values);

    // Then
    expect(statistics).toEqual(expected);
  });
});
