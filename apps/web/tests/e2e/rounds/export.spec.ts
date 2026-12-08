import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import {
  CSV_COLUMN_NAMES,
  csvColumns,
  csvRows,
  parseCsv,
} from "@/features/rounds/domain/round-export-csv-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import { withLocalDb } from "../helpers/local-db";
import { addRound, createPreparedUser } from "../helpers/round-fixtures";
import { nameUser } from "../helpers/teams";

const roundsText = translatorFor("rounds");

// 公式の的: アウトドア・122cmと80cmの10点的と、インドア・60cm。
const LARGE_FACE_ID = "a1000000-0000-0000-0000-000000000001";
const SMALL_FACE_ID = "a1000000-0000-0000-0000-000000000002";
const INDOOR_FACE_ID = "a1000000-0000-0000-0000-000000000004";

type SeedDistance = {
  distance: number;
  faceId: string;
  totalEnds: number;
  arrowsPerEnd: number;
  // 1エンド目に、1番のマスから順に置く矢。射手を省くと射手1にする。
  shots?: { str: string; int: number; shooter?: number }[];
};

type SeedRound = {
  name: string;
  date: string;
  format?: "indoor";
  distances: SeedDistance[];
};

// 屋外の形(各距離6エンド×6射)の距離。
const at70 = (shots?: SeedDistance["shots"]): SeedDistance => ({
  distance: 70,
  faceId: LARGE_FACE_ID,
  totalEnds: 6,
  arrowsPerEnd: 6,
  shots,
});
const at50 = (shots?: SeedDistance["shots"]): SeedDistance => ({
  distance: 50,
  faceId: SMALL_FACE_ID,
  totalEnds: 6,
  arrowsPerEnd: 6,
  shots,
});

const score = (str: string, shooter?: number) => ({
  str,
  int: str === "X" ? 10 : str === "M" ? 0 : Number(str),
  shooter,
});

// 件数の区切り(500件)を超える対象は画面の操作やRPCで作ると時間がかかるため、ローカルDBへ直接投入する。
async function insertRounds(email: string, rounds: SeedRound[]) {
  const values = rounds.map((round) => ({
    ...round,
    id: randomUUID(),
    distances: round.distances.map((distance, index) => ({
      ...distance,
      id: randomUUID(),
      key: String(index + 1).padStart(12, "0"),
    })),
  }));
  await withLocalDb(async (client) => {
    const user = await client.query<{ id: string }>(
      "select id from auth.users where email = $1",
      [email],
    );
    const userId = user.rows[0].id;
    const data = JSON.stringify(values);
    await client.query("begin");
    await client.query(
      `insert into public.rounds (id, name, date, format, bow_type, status)
       select r.id, r.name, r.date, coalesce(r.format, 'outdoor'), 'recurve', 'completed'
       from jsonb_to_recordset($1) as r(id uuid, name text, date date, format text)`,
      [data],
    );
    await client.query(
      `insert into public.round_owners (round_id, user_id, shooter_number)
       select r.id, $2, 1 from jsonb_to_recordset($1) as r(id uuid)`,
      [data, userId],
    );
    await client.query(
      `insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
       select (d.value->>'id')::uuid, r.id, d.value->>'key', (d.value->>'distance')::int,
         (d.value->>'totalEnds')::int, (d.value->>'arrowsPerEnd')::int, (d.value->>'faceId')::uuid
       from jsonb_to_recordset($1) as r(id uuid, distances jsonb), jsonb_array_elements(r.distances) as d(value)`,
      [data],
    );
    await client.query(
      `insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
       select r.id, (d.value->>'id')::uuid, 1, s.n, coalesce((s.value->>'shooter')::int, 1),
         s.value->>'str', (s.value->>'int')::int
       from jsonb_to_recordset($1) as r(id uuid, distances jsonb),
         jsonb_array_elements(r.distances) as d(value),
         jsonb_array_elements(coalesce(d.value->'shots', '[]')) with ordinality as s(value, n)`,
      [data],
    );
    await client.query("commit");
  });
}

// 右上のフィルターのアイコンを押して、パネルを開く。
async function openFilter(page: Page) {
  await page.getByTestId("history-controls-toggle").click();
  await expect(page.getByTestId("history-controls")).toBeVisible();
}

// 検索を押して、パネルを閉じる。横長では検索で閉じないため、ヘッダーのフィルターで閉じる。
async function applyFilter(page: Page) {
  await page
    .getByTestId("history-controls-apply")
    .filter({ visible: true })
    .click();
  const size = page.viewportSize();
  if (size !== null && size.width > size.height) {
    await page.getByTestId("history-controls-toggle").click();
  }
  await expect(
    page.getByRole("region", { name: roundsText("historyFilterTitle") }),
  ).toBeHidden();
}

function exportDialog(page: Page) {
  return page.getByRole("dialog", { name: roundsText("exportAction") });
}

async function openExportDialog(page: Page) {
  await page.getByRole("button", { name: roundsText("exportAction") }).click();
  await expect(exportDialog(page)).toBeVisible();
}

function runButton(page: Page) {
  return exportDialog(page).getByRole("button", {
    name: roundsText("exportRun"),
    exact: true,
  });
}

// 出力を押してパネルが閉じることを確かめ、保存されたファイルの名前と中身を得る。開き直したパネルで、結果の表示がなく出力のボタンに戻った(出力前の状態に戻った)ことを確かめる。
async function exportCsv(page: Page) {
  const downloading = page.waitForEvent("download");
  await runButton(page).click();
  await expect(exportDialog(page)).toBeHidden();
  const download = await downloading;
  const bytes = await readFile(await download.path());
  await openExportDialog(page);
  await expect(exportDialog(page).getByRole("status")).toHaveText("");
  await expect(runButton(page)).toBeEnabled();
  return {
    name: download.suggestedFilename(),
    bytes,
    text: bytes.toString("utf-8"),
  };
}

// 全てのテストは使い捨てのユーザーで前提を作る。
test.use({ storageState: { cookies: [], origins: [] } });

test("屋外に絞った点数一覧から出力すると、画面に未読み込みの続きを含む501件が、決まった見出しと値(射手の番号と名前を含む)のCSVで保存される", async ({
  page,
}) => {
  const credentials = await createPreparedUser(page, "e2e-export");
  await nameUser(credentials, "佐藤");
  const oldestName = '大会,"午後"';
  // 最も古い1件の翌日から、1日ずつ新しい500件。番号が大きいほど新しい。
  const others = Array.from({ length: 500 }, (_, index) => ({
    name: `対象-${String(index + 1).padStart(3, "0")}`,
    date: new Date(Date.UTC(2024, 0, index + 2)).toISOString().slice(0, 10),
  }));
  await insertRounds(credentials.email, [
    {
      name: oldestName,
      date: "2024-01-01",
      distances: [
        at70([score("X"), score("9"), score("M")]),
        at50([score("10"), score("8"), score("7", 2)]),
      ],
    },
    ...others.map((round) => ({ ...round, distances: [at70([score("9")])] })),
    {
      name: "対象外-インドア",
      date: "2026-03-01",
      format: "indoor",
      distances: [
        {
          distance: 18,
          faceId: INDOOR_FACE_ID,
          totalEnds: 10,
          arrowsPerEnd: 3,
        },
      ],
    },
  ]);
  // 点数一覧を開き、種別を屋外に絞って、最も古いラウンドが画面に未読み込みであることを確かめる。
  await page.goto("/rounds/history");
  await expect(page.getByText("対象外-インドア")).toBeVisible();
  await openFilter(page);
  await page.getByTestId("history-filter-format").click();
  await page
    .getByRole("option", {
      name: roundsText("formatOption.outdoor"),
      exact: true,
    })
    .click();
  await applyFilter(page);
  await expect(page.getByText("対象-500")).toBeVisible();
  await expect(page.getByText("対象外-インドア")).toHaveCount(0);
  await expect(page.getByText(oldestName)).toHaveCount(0);

  // パネルを開いて出力し、保存されたCSVの内容を確かめる。
  await openExportDialog(page);
  const file = await exportCsv(page);

  // 日時の値は、コンポーネントのテストが確かめる。
  expect(file.name).toMatch(/^aims_scores_\d{8}_\d{6}\.csv$/);
  expect([...file.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(parseCsv(file.text)[0]).toEqual(CSV_COLUMN_NAMES);
  const rounds = new Map(
    csvColumns(file.text, "round_number", "date", "name").map(
      ([number, date, name]) => [number, [date, name]],
    ),
  );
  // 実施日の新しい順に、一度ずつ並ぶ。
  const expectedRounds = [
    ...[...others].reverse(),
    { name: oldestName, date: "2024-01-01" },
  ];
  expect([...rounds]).toEqual(
    expectedRounds.map(({ date, name }, index) => [
      String(index + 1),
      [date, name],
    ]),
  );
  // 500件は矢が1本の1行、最も古い1件は矢が6本の6行である。
  expect(csvRows(file.text)).toHaveLength(506);

  const bands = "X-10-9-8-7-6-5-4-3-2-1";
  const common = ["501", "2024-01-01", oldestName, "outdoor", "recurve", "44"];
  const first = ["1", "true", "70", "122", "single", bands, "6", "6", "19"];
  const second = ["2", "true", "50", "80", "single", bands, "6", "6", "25"];
  // 射手1は名前を決めた利用者、射手2は利用者に紐づかない射手である。
  const named = ["1", "佐藤"];
  expect(csvRows(file.text).slice(-6)).toEqual([
    [...common, ...first, "1", "19", "1", "X", "10", ...named],
    [...common, ...first, "1", "19", "2", "9", "9", ...named],
    [...common, ...first, "1", "19", "3", "M", "0", ...named],
    [...common, ...second, "1", "25", "1", "10", "10", ...named],
    [...common, ...second, "1", "25", "2", "8", "8", ...named],
    [...common, ...second, "1", "25", "3", "7", "7", "2", ""],
  ]);
});

test("距離単位で50mに絞り得点順にして出力すると、距離の指定によらず共通の条件に一致するラウンドの全ての距離が、ラウンドの合計点の順で保存される", async ({
  page,
}) => {
  const credentials = await createPreparedUser(page, "e2e-export");
  const seventy = { distance: 70, totalEnds: 6, arrowsPerEnd: 6 };
  const distances = [
    seventy,
    {
      distance: 50,
      totalEnds: 6,
      arrowsPerEnd: 6,
      targetFaceId: SMALL_FACE_ID,
    },
  ];
  // 合計点は、先の練習が24、後の練習が16、七十だけが5である。
  await addRound(credentials, "先の練習", "2026-05-01", {
    completed: true,
    distances,
    shots: [
      { scoreStr: "7", scoreInt: 7, distanceIndex: 0 },
      { scoreStr: "9", scoreInt: 9, distanceIndex: 1 },
      { scoreStr: "8", scoreInt: 8, distanceIndex: 1 },
    ],
  });
  await addRound(credentials, "後の練習", "2026-05-02", {
    completed: true,
    distances,
    shots: [
      { scoreStr: "6", scoreInt: 6, distanceIndex: 0 },
      { scoreStr: "10", scoreInt: 10, distanceIndex: 1 },
    ],
  });
  await addRound(credentials, "七十だけ", "2026-05-03", {
    completed: true,
    distances: [seventy],
    shots: [{ scoreStr: "5", scoreInt: 5, distanceIndex: 0 }],
  });

  // 点数一覧を開き、距離単位にして50mと得点の高い順で検索する。一覧は50mの距離を小計の順に表示する。
  await page.goto("/rounds/history");
  await expect(page.getByRole("listitem")).toHaveCount(3);
  await openFilter(page);
  await page.getByTestId("history-unit-distance").click();
  await page.getByTestId("history-filter-distance-select").click();
  await page.getByTestId("history-distance-dialog-distance").fill("50");
  await page.getByTestId("history-distance-dialog-confirm").click();
  await expect(page.getByTestId("history-distance-dialog-confirm")).toHaveCount(
    0,
  );
  await page.getByTestId("history-sort-score-direction").click();
  await page
    .getByRole("option", {
      name: roundsText("historyScoreDirection.desc"),
      exact: true,
    })
    .click();
  await applyFilter(page);
  await expect(page.getByRole("listitem")).toHaveText([
    /先の練習.*50m/,
    /後の練習.*50m/,
  ]);

  // パネルを開いて出力し、距離の指定によらず3件のラウンドの全ての距離が、合計点の高い順に保存されたことを確かめる。
  await openExportDialog(page);
  const file = await exportCsv(page);

  expect(
    csvColumns(
      file.text,
      "round_number",
      "name",
      "round_total",
      "distance_number",
      "distance",
      "distance_total",
      "score_str",
    ),
  ).toEqual([
    ["1", "先の練習", "24", "1", "70", "7", "7"],
    ["1", "先の練習", "24", "2", "50", "17", "9"],
    ["1", "先の練習", "24", "2", "50", "17", "8"],
    ["2", "後の練習", "16", "1", "70", "6", "6"],
    ["2", "後の練習", "16", "2", "50", "10", "10"],
    ["3", "七十だけ", "5", "1", "70", "5", "5"],
  ]);
});
