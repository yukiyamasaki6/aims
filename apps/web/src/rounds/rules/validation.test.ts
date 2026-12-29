import { describe, expect, it } from "vitest";
import {
  DISTANCE_LIMITS,
  type Distance,
  type DistanceDraft,
  type RoundConfig,
  type Shot,
  validateArrowCountInput,
  validateDistanceDraft,
  validateRoundConfig,
  validateTotalInput,
} from ".";
import { seedTargetFace } from "./target-face-test-helpers";

const validRoundDraft: RoundConfig = {
  name: "朝練",
  roundDate: "2026-09-15",
  format: "outdoor",
  bowType: "recurve",
  category: "practice",
  weather: null,
  wind: null,
};

const UNMARKED_ERROR = "unmarkedDistances";

describe("validateRoundConfig", () => {
  describe("すべての項目が有効な場合", () => {
    it("入力内容をそのまま検証済みの設定として返す", () => {
      // Given
      // When
      const result = validateRoundConfig(validRoundDraft, false);

      // Then
      expect(result).toEqual({
        type: "valid",
        config: {
          name: "朝練",
          roundDate: "2026-09-15",
          format: "outdoor",
          bowType: "recurve",
          category: "practice",
          weather: null,
          wind: null,
        },
      });
    });
  });

  describe("実施日", () => {
    it("空の場合は実施日のエラーを返す", () => {
      // Given
      // When
      const result = validateRoundConfig(
        { ...validRoundDraft, roundDate: "" },
        false,
      );

      // Then
      expect(result).toEqual({
        type: "invalid",
        errors: { roundDate: "required" },
      });
    });
  });

  describe("種別", () => {
    describe("Unmarkedの距離が残っていない場合", () => {
      it("どの種別にも変更できる", () => {
        // Given
        // When
        const results = ["outdoor", "indoor", "field"].map(
          (format) =>
            validateRoundConfig({ ...validRoundDraft, format }, false).type,
        );

        // Then
        expect(results).toEqual(["valid", "valid", "valid"]);
      });
    });

    describe("Unmarkedの距離が残っている場合", () => {
      it("フィールドには変更できる", () => {
        // Given
        // When
        const result = validateRoundConfig(
          { ...validRoundDraft, format: "field" },
          true,
        );

        // Then
        expect(result.type).toBe("valid");
      });

      it("フィールド以外には変更できず、種別のエラーを返す", () => {
        // Given
        // When
        const results = ["outdoor", "indoor"].map((format) =>
          validateRoundConfig({ ...validRoundDraft, format }, true),
        );

        // Then
        expect(results).toEqual([
          { type: "invalid", errors: { format: UNMARKED_ERROR } },
          { type: "invalid", errors: { format: UNMARKED_ERROR } },
        ]);
      });
    });
  });

  describe("複数の項目が無効な場合", () => {
    it("無効な項目すべてのエラーを返す", () => {
      // Given
      // When
      const result = validateRoundConfig(
        {
          ...validRoundDraft,
          roundDate: "",
          format: "indoor",
        },
        true,
      );

      // Then
      expect(result).toEqual({
        type: "invalid",
        errors: {
          roundDate: "required",
          format: UNMARKED_ERROR,
        },
      });
    });
  });
});

const validDraft: Distance = {
  id: "distance-1",
  position_key: "a",
  distance: 70,
  total_ends: 6,
  arrows_per_end: 6,
  target_face_id: "face-1",
  is_marked: true,
  mode: "shots",
  total: null,
};

const POSITIVE_INTEGER_ERROR = "notPositiveInteger";

// 矢は無く、素点入力の距離なので的は見ない(範囲だけを見る)。
function validate(draft: DistanceDraft) {
  return validateDistanceDraft(draft, [], []);
}

describe("validateDistanceDraft", () => {
  describe("すべての項目が有効な場合", () => {
    it("入力内容を検証済みの距離設定として返す", () => {
      // Given
      // When
      const result = validate(validDraft);

      // Then
      expect(result).toEqual({
        type: "valid",
        distance: {
          id: "distance-1",
          position_key: "a",
          distance: 70,
          total_ends: 6,
          arrows_per_end: 6,
          target_face_id: "face-1",
          is_marked: true,
          mode: "shots",
          total: null,
        },
      });
    });
  });

  describe("距離", () => {
    describe("Unmarkedの場合", () => {
      it("未入力でも有効になる", () => {
        // Given
        // When
        const result = validate({
          ...validDraft,
          is_marked: false,
          distance: null,
        });

        // Then
        expect(result).toEqual({
          type: "valid",
          distance: {
            id: "distance-1",
            position_key: "a",
            distance: null,
            total_ends: 6,
            arrows_per_end: 6,
            target_face_id: "face-1",
            is_marked: false,
            mode: "shots",
            total: null,
          },
        });
      });
    });

    describe("Markedの場合", () => {
      it("未入力なら距離のエラーを返す", () => {
        // Given
        // When
        const result = validate({ ...validDraft, distance: null });

        // Then
        expect(result).toEqual({
          type: "invalid",
          errors: { distance: "required" },
        });
      });
    });
  });

  describe.each([
    ["射数/エンド", "arrows_per_end", "arrowsPerEnd"],
    ["総エンド数", "total_ends", "totalEnds"],
  ] as const)("%s", (_label, field, errorField) => {
    it("未入力・整数でない・1未満の場合はその項目のエラーを返す", () => {
      // Given
      // When
      const results = [null, 1.5, 0].map((value) =>
        validate({ ...validDraft, [field]: value }),
      );

      // Then
      const expected = {
        type: "invalid",
        errors: { [errorField]: POSITIVE_INTEGER_ERROR },
      };
      expect(results).toEqual([expected, expected, expected]);
    });
  });

  describe("範囲", () => {
    it.each([
      ["距離(m)", "distance", "distance", DISTANCE_LIMITS.distance],
      [
        "射数/エンド",
        "arrows_per_end",
        "arrowsPerEnd",
        DISTANCE_LIMITS.arrowsPerEnd,
      ],
      ["総エンド数", "total_ends", "totalEnds", DISTANCE_LIMITS.totalEnds],
    ] as const)(
      "%sは、1と上限が有効で、0・負・小数は1以上の整数でないエラー、上限を超えるとtooLargeになる",
      (_label, field, errorField, max) => {
        // Given
        // 値そのものが検証の対象のため、実際にない大きさの値を使う。
        const values = [1, max, 0, -1, 70.5, max + 1];

        // When
        const results = values.map((value) =>
          validate({ ...validDraft, [field]: value }),
        );

        // Then
        const invalid = (error: string) => ({
          type: "invalid",
          errors: { [errorField]: error },
        });
        expect(results.map((r) => r.type)).toEqual([
          "valid",
          "valid",
          "invalid",
          "invalid",
          "invalid",
          "invalid",
        ]);
        expect(results.slice(2)).toEqual([
          invalid(POSITIVE_INTEGER_ERROR),
          invalid(POSITIVE_INTEGER_ERROR),
          invalid(POSITIVE_INTEGER_ERROR),
          invalid("tooLarge"),
        ]);
      },
    );

    it.each([
      ["距離(m)", "distance", "distance"],
      ["射数/エンド", "arrows_per_end", "arrowsPerEnd"],
      ["総エンド数", "total_ends", "totalEnds"],
    ] as const)(
      "%sに桁あふれする大きさの値を入れても、tooLargeになる",
      (_label, field, errorField) => {
        // Given
        // 値そのものが検証の対象のため、実際にない大きさの値を使う。
        const hugeValues = [Number.MAX_SAFE_INTEGER, 1e21];

        // When
        const results = hugeValues.map((value) =>
          validate({ ...validDraft, [field]: value }),
        );

        // Then
        const expected = {
          type: "invalid",
          errors: { [errorField]: "tooLarge" },
        };
        expect(results).toEqual([expected, expected]);
      },
    );

    it("Unmarkedでも、距離(m)に入れた範囲外の値はエラーになり、未入力は有効になる", () => {
      // Given
      const unmarked = { ...validDraft, is_marked: false };

      // When
      const empty = validate({ ...unmarked, distance: null });
      const outOfRange = validate({ ...unmarked, distance: 0 });

      // Then
      expect(empty.type).toBe("valid");
      expect(outOfRange).toEqual({
        type: "invalid",
        errors: { distance: POSITIVE_INTEGER_ERROR },
      });
    });
  });

  describe("記録済みの矢に収まるか", () => {
    // 屋外の12エンド×3射の距離で、エンド3に3本が記録されている。
    const origin: Distance = {
      ...validDraft,
      total_ends: 12,
      arrows_per_end: 3,
    };
    const shot = (
      endNumber: number,
      shotNumber: number,
      scoreStr = "10",
      scoreInt = 10,
    ): Shot => ({
      distance_id: "distance-1",
      end_number: endNumber,
      score_str: scoreStr,
      score_int: scoreInt,
      shot_number: shotNumber,
      shooter_number: 1,
      x: null,
      y: null,
    });
    const shots = [
      shot(3, 1, "10", 10),
      shot(3, 2, "9", 9),
      shot(3, 3, "8", 8),
    ];
    const change = (config: Partial<DistanceDraft>, withShots = shots) =>
      validateDistanceDraft({ ...origin, ...config }, withShots, []);
    const unfit = { type: "invalid", errors: { shotsUnfit: "shotsUnfit" } };

    it("総エンド数は、記録済みの最大のエンドと同じ値までは保存でき、それより小さいと収まらない", () => {
      // Given
      // When
      const results = [18, 3, 2].map((totalEnds) =>
        change({ total_ends: totalEnds }),
      );

      // Then
      expect(results.map((r) => r.type)).toEqual(["valid", "valid", "invalid"]);
      expect(results[2]).toEqual(unfit);
    });

    it("射数/エンドは、記録済みの最大のマスの番号と同じ値までは保存でき、それより小さいと収まらない", () => {
      // Given
      // When
      const results = [6, 3, 2].map((arrowsPerEnd) =>
        change({ arrows_per_end: arrowsPerEnd }),
      );

      // Then
      expect(results.map((r) => r.type)).toEqual(["valid", "valid", "invalid"]);
      expect(results[2]).toEqual(unfit);
    });

    it("記録済みのマスの番号が新しい射数/エンドを超えるときだけ収まらず、矢の数が少なくても同じである", () => {
      // Given
      const lastCell = [shot(3, 3, "10", 10)];

      // When
      const result = change({ arrows_per_end: 2 }, lastCell);
      const fits = change({ arrows_per_end: 3 }, lastCell);

      // Then
      expect(result).toEqual(unfit);
      expect(fits.type).toBe("valid");
    });

    it("範囲のエラーがあるときは、収まるかの判定を足さない", () => {
      // Given
      // When
      const result = change({ total_ends: 0 });

      // Then
      expect(result).toEqual({
        type: "invalid",
        errors: { totalEnds: POSITIVE_INTEGER_ERROR },
      });
    });
  });

  describe("複数の項目が無効な場合", () => {
    it("複数の項目が上限を超えると、超えた項目すべてにtooLargeを返す", () => {
      // Given
      // 値そのものが検証の対象のため、実際にない大きさの値を使う。
      // When
      const result = validate({
        ...validDraft,
        distance: DISTANCE_LIMITS.distance + 1,
        arrows_per_end: DISTANCE_LIMITS.arrowsPerEnd + 1,
        total_ends: DISTANCE_LIMITS.totalEnds + 1,
      });

      // Then
      expect(result).toEqual({
        type: "invalid",
        errors: {
          distance: "tooLarge",
          arrowsPerEnd: "tooLarge",
          totalEnds: "tooLarge",
        },
      });
    });

    it("無効な項目すべてのエラーを返す", () => {
      // Given
      // When
      const result = validate({
        ...validDraft,
        distance: null,
        arrows_per_end: null,
        total_ends: 0,
      });

      // Then
      expect(result).toEqual({
        type: "invalid",
        errors: {
          distance: "required",
          arrowsPerEnd: POSITIVE_INTEGER_ERROR,
          totalEnds: POSITIVE_INTEGER_ERROR,
        },
      });
    });
  });
});

// 屋外122cmの的(最高点10)の6エンド×6射の小計入力の距離。上限は360。
const OUTDOOR_FACE = seedTargetFace("A1");
const totalDistance: Distance = {
  ...validDraft,
  target_face_id: OUTDOOR_FACE.id,
  mode: "total",
  total: null,
};

describe("validateTotalInput", () => {
  describe("0以上で上限以下の整数の場合", () => {
    it("0と上限ちょうどは、その値で有効になる", () => {
      // Given
      // When
      const results = ["0", "360"].map((raw) =>
        validateTotalInput(raw, totalDistance, [OUTDOOR_FACE]),
      );

      // Then
      expect(results).toEqual([
        { type: "valid", value: 0 },
        { type: "valid", value: 360 },
      ]);
    });
  });

  describe("上限を超える場合", () => {
    it("上限超えとして、上限の値を返す", () => {
      // Given
      // When
      const result = validateTotalInput("361", totalDistance, [OUTDOOR_FACE]);

      // Then
      expect(result).toEqual({ type: "invalid", error: "tooLarge", max: 360 });
    });
  });

  describe("0以上の整数でない場合", () => {
    it("負の値、小数、空、整数の数字列でない表記は、0以上の整数でないとして無効になる", () => {
      // Given
      // When
      const results = ["-1", "1.5", "", "1e2", "+5", "0x10"].map((raw) =>
        validateTotalInput(raw, totalDistance, [OUTDOOR_FACE]),
      );

      // Then
      expect(results).toEqual(
        Array(6).fill({ type: "invalid", error: "notNonNegativeInteger" }),
      );
    });
  });
});

describe("validateArrowCountInput", () => {
  describe("0以上720以下の整数の場合", () => {
    it("0と720は、その値で有効になる", () => {
      // Given
      // When
      const results = ["0", "720"].map(validateArrowCountInput);

      // Then
      expect(results).toEqual([
        { type: "valid", value: 0 },
        { type: "valid", value: 720 },
      ]);
    });
  });

  describe("空の場合", () => {
    it("0として有効になる", () => {
      // Given
      // When
      const result = validateArrowCountInput("");

      // Then
      expect(result).toEqual({ type: "valid", value: 0 });
    });
  });

  describe("720を超える場合", () => {
    it("上限超えとして、上限の720を返す", () => {
      // Given
      // When
      const result = validateArrowCountInput("721");

      // Then
      expect(result).toEqual({ type: "invalid", error: "tooLarge", max: 720 });
    });
  });

  describe("0以上の整数でない場合", () => {
    it("負の値、小数、整数の数字列でない表記は、0以上の整数でないとして無効になる", () => {
      // Given
      // When
      const results = ["-1", "1.5", "1e2", "+5", "0x10"].map(
        validateArrowCountInput,
      );

      // Then
      expect(results).toEqual(
        Array(5).fill({ type: "invalid", error: "notNonNegativeInteger" }),
      );
    });
  });
});

describe("validateDistanceDraft(入力済みの小計が収まるか)", () => {
  describe("小計300の距離の構成を変える場合", () => {
    it("上限が300の5エンド×6射は有効で、上限が240の4エンド×6射は小計が収まらない", () => {
      // Given
      const origin: Distance = { ...totalDistance, total: 300 };

      // When
      const results = [5, 4].map((totalEnds) =>
        validateDistanceDraft(
          { ...origin, total_ends: totalEnds },
          [],
          [OUTDOOR_FACE],
        ),
      );

      // Then
      expect(results[0].type).toBe("valid");
      expect(results[1]).toEqual({
        type: "invalid",
        errors: { totalUnfit: "totalUnfit" },
      });
    });
  });
});
