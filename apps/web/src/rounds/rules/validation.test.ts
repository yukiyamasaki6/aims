import { describe, expect, it } from "vitest";
import {
  DISTANCE_LIMITS,
  type Distance,
  type DistanceDraft,
  type RoundConfig,
  type ScoringTargetFace,
  type Shot,
  validateDistanceDraft,
  validateRoundConfig,
} from ".";

const validRoundDraft: RoundConfig = {
  name: "午前練習",
  roundDate: "2026-09-15",
  format: "outdoor",
  bowType: "recurve",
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
          name: "午前練習",
          roundDate: "2026-09-15",
          format: "outdoor",
          bowType: "recurve",
        },
      });
    });
  });

  describe("ラウンド名", () => {
    it("名前はダイアログで編集しないため検証せず、51文字の名前でも他の項目が有効なら有効で、名前の誤りを返さない", () => {
      // Given
      const draft = { ...validRoundDraft, name: "あ".repeat(51) };

      // When
      const result = validateRoundConfig(draft, false);

      // Then
      expect(result).toEqual({ type: "valid", config: draft });
    });

    it("51文字の名前があっても、他の項目の誤りだけを返し、名前の誤りを含めない", () => {
      // Given
      const draft = {
        ...validRoundDraft,
        name: "あ".repeat(51),
        roundDate: "",
      };

      // When
      const result = validateRoundConfig(draft, false);

      // Then
      expect(result).toEqual({
        type: "invalid",
        errors: { roundDate: "required" },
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
};

const POSITIVE_INTEGER_ERROR = "notPositiveInteger";

// 起点は検証する下書きと同じ構成にし、矢も的も無い(範囲だけを見る)。
function validate(draft: DistanceDraft) {
  return validateDistanceDraft(draft, validDraft, [], []);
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
    it("1から有効で、0以下はエラーになる", () => {
      // Given
      // When
      const results = [0, 1, 2].map(
        (value) => validate({ ...validDraft, [field]: value }).type,
      );

      // Then
      expect(results).toEqual(["invalid", "valid", "valid"]);
    });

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

    it("上限は項目ごとに違い、距離(m)は100、総エンド数は60、射数/エンドは12まで有効になる", () => {
      // Given
      // 値そのものが検証の対象のため、実際にない大きさの値を使う。
      const atLimit = { distance: 100, total_ends: 60, arrows_per_end: 12 };

      // When
      const atLimitResult = validate({ ...validDraft, ...atLimit });
      const arrowsOverTwelve = validate({ ...validDraft, arrows_per_end: 13 });
      const arrowsAtHundred = validate({ ...validDraft, arrows_per_end: 100 });
      const endsAtThirteen = validate({ ...validDraft, total_ends: 13 });
      const distanceAtThirteen = validate({ ...validDraft, distance: 13 });
      const endsAtHundred = validate({ ...validDraft, total_ends: 100 });
      const endsOverSixty = validate({ ...validDraft, total_ends: 61 });
      const distanceOverHundred = validate({ ...validDraft, distance: 101 });

      // Then
      expect(atLimitResult.type).toBe("valid");
      expect(arrowsOverTwelve).toEqual({
        type: "invalid",
        errors: { arrowsPerEnd: "tooLarge" },
      });
      expect(arrowsAtHundred).toEqual({
        type: "invalid",
        errors: { arrowsPerEnd: "tooLarge" },
      });
      expect(endsAtThirteen.type).toBe("valid");
      expect(distanceAtThirteen.type).toBe("valid");
      expect(endsAtHundred).toEqual({
        type: "invalid",
        errors: { totalEnds: "tooLarge" },
      });
      expect(endsOverSixty).toEqual({
        type: "invalid",
        errors: { totalEnds: "tooLarge" },
      });
      expect(distanceOverHundred).toEqual({
        type: "invalid",
        errors: { distance: "tooLarge" },
      });
    });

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

    it("Unmarkedでも、距離(m)は上限ちょうどまで有効で、超えるとtooLargeになる", () => {
      // Given
      const unmarked = { ...validDraft, is_marked: false };

      // When
      const atLimit = validate({
        ...unmarked,
        distance: DISTANCE_LIMITS.distance,
      });
      const overLimit = validate({
        ...unmarked,
        distance: DISTANCE_LIMITS.distance + 1,
      });

      // Then
      expect(atLimit.type).toBe("valid");
      expect(overLimit).toEqual({
        type: "invalid",
        errors: { distance: "tooLarge" },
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
    });
    const shots = [
      shot(3, 1, "10", 10),
      shot(3, 2, "9", 9),
      shot(3, 3, "8", 8),
    ];
    const faces: ScoringTargetFace[] = [
      {
        id: "face-1",
        target_face_spots: [
          {
            target_face_rings: [10, 9, 8].map((n, i) => ({
              score_str: String(n),
              score_int: n,
              z_index: 10 - i,
              color: "#000000",
            })),
          },
        ],
      },
    ];
    const change = (config: Partial<DistanceDraft>, withShots = shots) =>
      validateDistanceDraft({ ...origin, ...config }, origin, withShots, faces);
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

    it("他の距離の矢は、収まるかの判定に入れない", () => {
      // Given
      const others = shots.map((s) => ({ ...s, distance_id: "distance-2" }));

      // When
      const result = change({ total_ends: 2 }, others);

      // Then
      expect(result.type).toBe("valid");
    });

    it("的の一覧が取れていない的は、点数を判定せず収まるとして通す", () => {
      // Given
      // When
      const result = validateDistanceDraft(
        { ...origin, total_ends: 3 },
        origin,
        shots,
        [],
      );

      // Then
      expect(result.type).toBe("valid");
    });

    it("総エンド数も射数/エンドも変わらない保存は、矢が収まらない状態でも判定しない", () => {
      // Given
      // 他の端末の操作で、総エンド数を超えるエンドの矢が届いた状態。
      const beyond = [shot(14, 1, "10", 10)];

      // When
      const result = change({ distance: 50 }, beyond);

      // Then
      expect(result.type).toBe("valid");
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
