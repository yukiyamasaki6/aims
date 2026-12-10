import { describe, expect, it } from "vitest";
import type { PresetRecord, TargetFaceOption } from "../rules";
import {
  seedTargetFace,
  seedTargetFaces,
  withReversedArrays,
} from "../rules/target-face-test-helpers";
import { orderTargetFaces, presetsOf } from "./order";

// 公式の的19件の表示順。
const SEED_ORDER = [
  "a1000000-0000-0000-0000-000000000001",
  "a1000000-0000-0000-0000-000000000002",
  "a1000000-0000-0000-0000-000000000003",
  "a1000000-0000-0000-0000-000000000004",
  "a1000000-0000-0000-0000-000000000005",
  "a1000000-0000-0000-0000-000000000006",
  "b1000000-0000-0000-0000-000000000001",
  "b1000000-0000-0000-0000-000000000003",
  "b1000000-0000-0000-0000-000000000004",
  "a1000000-0000-0000-0000-000000000007",
  "a1000000-0000-0000-0000-000000000008",
  "a1000000-0000-0000-0000-000000000009",
  "b1000000-0000-0000-0000-000000000002",
  "b1000000-0000-0000-0000-000000000005",
  "b1000000-0000-0000-0000-000000000006",
  "a1000000-0000-0000-0000-000000000010",
  "a1000000-0000-0000-0000-000000000011",
  "a1000000-0000-0000-0000-000000000012",
  "a1000000-0000-0000-0000-000000000013",
];

// 並びの規則を段ごとに確かめる合成の的。比較が読む属性と、点数帯の下限を決める1つのリングだけを持つ。
type Ranked = {
  id: string;
  format: string;
  size: number;
  bow_type: string[];
  placement: string;
  minScore: number;
};

function ranked({ minScore, ...attributes }: Ranked): TargetFaceOption {
  return {
    ...attributes,
    target_face_spots: [
      {
        center_x: 0,
        center_y: 0,
        target_face_rings: [
          {
            radius: 1,
            color: "#FFE552",
            line_color: null,
            z_index: 1,
            score_str: String(minScore),
            score_int: minScore,
          },
        ],
      },
    ],
  };
}

// 比較する段より下の条件で、先に並ぶ側の値と後に並ぶ側の値。
const FAVORED: Ranked = {
  id: "a",
  format: "indoor",
  size: 122,
  bow_type: ["recurve"],
  placement: "single",
  minScore: 1,
};
const DISFAVORED: Ranked = {
  id: "z",
  format: "indoor",
  size: 40,
  bow_type: ["compound"],
  placement: "vertical",
  minScore: 6,
};

const idsOf = (faces: TargetFaceOption[]) => faces.map((face) => face.id);

describe("orderTargetFaces", () => {
  it("公式の的19件を逆順で渡すと、表示順に並べる", () => {
    // Given

    // When
    const byId = new Map(seedTargetFaces().map((face) => [face.id, face]));
    const reversed = [...SEED_ORDER]
      .reverse()
      .map((id) => byId.get(id) as TargetFaceOption);
    const ordered = orderTargetFaces(reversed);

    // Then
    expect(idsOf(ordered)).toEqual(SEED_ORDER);
  });

  it("元の配列を並べ替えない", () => {
    // Given
    const records = [seedTargetFace("A10"), seedTargetFace("A1")];

    // When
    orderTargetFaces(records);

    // Then
    expect(idsOf(records)).toEqual([
      "a1000000-0000-0000-0000-000000000010",
      "a1000000-0000-0000-0000-000000000001",
    ]);
  });

  // 下の条件が逆の順を示す組合せは公式の的に無いものを含むが、段の優先の判定そのものが検証の対象である。
  it.each<[string, Ranked, Ranked]>([
    [
      "種別はoutdoorがindoorより先",
      { ...DISFAVORED, format: "outdoor" },
      { ...FAVORED, format: "indoor" },
    ],
    [
      "種別はindoorがfieldより先",
      { ...DISFAVORED, format: "indoor" },
      { ...FAVORED, format: "field" },
    ],
    [
      "サイズは大きい方が先",
      { ...DISFAVORED, size: 80 },
      { ...FAVORED, size: 60 },
    ],
    [
      "弓種はリカーブを含む的がコンパウンドだけの的より先",
      { ...DISFAVORED, size: 60, bow_type: ["recurve", "compound"] },
      { ...FAVORED, size: 60, bow_type: ["compound"] },
    ],
    [
      "配置は単一が三角三つ目より先",
      { ...DISFAVORED, size: 60, bow_type: ["recurve"], placement: "single" },
      { ...FAVORED, size: 60, placement: "triangle" },
    ],
    [
      "配置は三角三つ目が縦三つ目より先",
      {
        ...DISFAVORED,
        size: 60,
        bow_type: ["recurve"],
        placement: "triangle",
      },
      { ...FAVORED, size: 60, placement: "vertical" },
    ],
    [
      "点数帯は下限の低い方が先",
      {
        ...DISFAVORED,
        size: 60,
        bow_type: ["recurve"],
        placement: "single",
        minScore: 1,
      },
      { ...FAVORED, size: 60, minScore: 5 },
    ],
  ])("%s(下の条件が逆の順を示しても変わらない)", (_rule, first, second) => {
    // Given

    // When
    const ordered = orderTargetFaces([ranked(second), ranked(first)]);

    // Then
    expect(idsOf(ordered)).toEqual([first.id, second.id]);
  });

  // 公式の的にベアボウだけの的は無いが、弓種の群の判定が検証の対象である。
  it("ベアボウだけの的は、コンパウンドだけの的より先に並べる", () => {
    // Given

    // When
    const compoundOnly = ranked({ ...FAVORED, bow_type: ["compound"] });
    const barebowOnly = ranked({
      ...DISFAVORED,
      size: 122,
      bow_type: ["barebow"],
    });
    const ordered = orderTargetFaces([compoundOnly, barebowOnly]);

    // Then
    expect(idsOf(ordered)).toEqual(["z", "a"]);
  });

  // 公式の的に属性が全て同じ2件は無いが、同順位の並びの再現が検証の対象である。
  it("他の属性が同じならIDの昇順に並べ、渡す順によらない", () => {
    // Given

    // When
    const first = ranked({ ...FAVORED, id: "a" });
    const second = ranked({ ...FAVORED, id: "b" });
    const fromReversed = orderTargetFaces([second, first]);
    const fromOrdered = orderTargetFaces([first, second]);

    // Then
    expect(idsOf(fromReversed)).toEqual(["a", "b"]);
    expect(idsOf(fromOrdered)).toEqual(["a", "b"]);
  });

  it("弓種、スポット、リングの配列の順が逆でも、同じ順に並べる", () => {
    // Given

    // When
    const ordered = orderTargetFaces(seedTargetFaces().map(withReversedArrays));

    // Then
    expect(idsOf(ordered)).toEqual(SEED_ORDER);
  });
});

type PresetOverrides = {
  id: string;
  format?: string;
  bow_type?: string;
  created_at?: string;
  owner_id?: string | null;
  distances?: { position_key: string; distance: number | null }[];
};

function preset({
  id,
  format = "outdoor",
  bow_type = "recurve",
  created_at = "2026-09-01T00:00:00Z",
  owner_id = null,
  distances = [{ position_key: "a", distance: 70 }],
}: PresetOverrides): PresetRecord {
  return {
    id,
    name: id,
    format,
    bow_type,
    owner_id,
    created_at,
    preset_distances: distances.map((d, index) => ({
      id: `${id}-distance-${index}`,
      position_key: d.position_key,
      distance: d.distance,
      is_marked: true,
      total_ends: 6,
      arrows_per_end: 6,
      target_face_id: "face-1",
      target_faces: { size: 122, target_face_spots: [] },
    })),
  };
}

function sortedIds(presets: PresetRecord[]) {
  // 並びは公開の関数(presetsOf)の結果で確かめる。owner_idが全て同じ(公式)なので、並びは公式の側に出る。
  return presetsOf(presets).global.map((p) => p.id);
}

describe("presetsOf: 並び順", () => {
  it("種別をアウトドア・インドア・フィールドの順に並べる", () => {
    // Given

    // When
    const ids = sortedIds([
      preset({ id: "field", format: "field" }),
      preset({ id: "outdoor", format: "outdoor" }),
      preset({ id: "indoor", format: "indoor" }),
    ]);

    // Then
    expect(ids).toEqual(["outdoor", "indoor", "field"]);
  });

  it("同じ種別の中では、弓種をリカーブ・コンパウンド・ベアボウの順に並べる", () => {
    // Given

    // When
    const ids = sortedIds([
      preset({ id: "barebow", bow_type: "barebow" }),
      preset({ id: "compound", bow_type: "compound" }),
      preset({ id: "recurve", bow_type: "recurve" }),
    ]);

    // Then
    expect(ids).toEqual(["recurve", "compound", "barebow"]);
  });

  it("同じ種別・弓種の中では、距離の数が多い方を上に並べる", () => {
    // Given

    // When
    const ids = sortedIds([
      preset({ id: "one", distances: [{ position_key: "a", distance: 90 }] }),
      preset({
        id: "two",
        distances: [
          { position_key: "a", distance: 30 },
          { position_key: "b", distance: 30 },
        ],
      }),
    ]);

    // Then
    expect(ids).toEqual(["two", "one"]);
  });

  it("距離の数が同じ場合は、並び順の先頭から見て距離が大きい方を上に並べ、距離未設定は最も小さいものとして扱う", () => {
    // Given

    // When
    const ids = sortedIds([
      preset({
        id: "70-unset",
        distances: [
          { position_key: "a", distance: 70 },
          { position_key: "b", distance: null },
        ],
      }),
      preset({
        id: "70-30",
        // 登録順ではなく並び順の先頭（position_keyの順）から比べる。
        distances: [
          { position_key: "b", distance: 30 },
          { position_key: "a", distance: 70 },
        ],
      }),
      preset({
        id: "70-50",
        distances: [
          { position_key: "a", distance: 70 },
          { position_key: "b", distance: 50 },
        ],
      }),
    ]);

    // Then
    expect(ids).toEqual(["70-50", "70-30", "70-unset"]);
  });

  it("構成がすべて同じ場合は、作成日時が新しい方を上に並べる", () => {
    // Given

    // When
    const ids = sortedIds([
      preset({ id: "older", created_at: "2026-09-01T00:00:00Z" }),
      preset({ id: "newer", created_at: "2026-09-02T00:00:00Z" }),
    ]);

    // Then
    expect(ids).toEqual(["newer", "older"]);
  });
});

describe("presetsOf", () => {
  it("owner_idの有無で個人と公式に振り分け、それぞれを構成の順に並べる", () => {
    // Given
    const records = [
      preset({ id: "global-field", format: "field" }),
      preset({ id: "personal-indoor", format: "indoor", owner_id: "user-1" }),
      preset({ id: "global-outdoor", format: "outdoor" }),
      preset({ id: "personal-outdoor", format: "outdoor", owner_id: "user-1" }),
    ];

    // When
    const result = presetsOf(records);

    // Then
    expect(result.personal.map((p) => p.id)).toEqual([
      "personal-outdoor",
      "personal-indoor",
    ]);
    expect(result.global.map((p) => p.id)).toEqual([
      "global-outdoor",
      "global-field",
    ]);
  });

  it("元の配列を変えない", () => {
    // Given
    const records = [
      preset({ id: "field", format: "field" }),
      preset({ id: "outdoor", format: "outdoor" }),
    ];

    // When
    presetsOf(records);

    // Then
    expect(records.map((p) => p.id)).toEqual(["field", "outdoor"]);
  });
});
