import type { FetchResult } from "../domain/fetch-status";
import type { HistoryCondition } from "../domain/history-view-state";
import {
  type RoundExportItem,
  roundExportHeaderOf,
  roundExportItemCsvOf,
} from "../domain/round-export";
import {
  excludedRoundJudge,
  type RoundExclusions,
} from "../domain/rounds-list-view";
import type { TargetFaceOption } from "../domain/target-face";
import type { RoundFetching } from "./round-fetching";

// 1回に受け取る項目の件数。
const PAGE_SIZE = { round: 500, distance: 2000 } as const;

type RoundExportRequest = {
  condition: HistoryCondition;
  // 点数一覧の内容を表示できていないときはnull。
  exclusions: RoundExclusions | null;
  isCurrent: () => boolean;
  onProgress: (percent: number) => void;
};

export type RoundExport = {
  // 成功の値はCSVのファイルで、対象0件はnull。
  exportRounds(request: RoundExportRequest): Promise<FetchResult<Blob | null>>;
};

type Fetching = Pick<RoundFetching, "fetchExportPage" | "fetchTargetFaces">;

const failed = { status: "error", reason: "failed" } as const;

// 受け取った項目を端末の状態で除き、1回分ごとのCSVの断片にする。項目と行は持ち続けない。
function createCsvParts(
  { condition }: RoundExportRequest,
  exclusions: RoundExclusions,
  faces: readonly TargetFaceOption[],
) {
  const isExcluded = excludedRoundJudge(exclusions);
  const targetFaces = new Map(faces.map((face) => [face.id, face]));
  // ラウンド番号は、出すラウンドに、初めて現れた順に振る。
  const roundNumbers = new Map<string, number>();
  const parts: Blob[] = [];

  function append(items: readonly RoundExportItem[]) {
    let text = "";
    for (const item of items) {
      if (isExcluded(item.roundId)) continue;
      const roundNumber =
        roundNumbers.get(item.roundId) ?? roundNumbers.size + 1;
      roundNumbers.set(item.roundId, roundNumber);
      text += roundExportItemCsvOf({
        item,
        unit: condition.unit,
        roundNumber,
        targetFaces,
      });
    }
    parts.push(new Blob([text]));
  }

  // 出す項目がなければファイルを作らない(対象0件)。
  function toFile(): Blob | null {
    if (roundNumbers.size === 0) return null;
    return new Blob([roundExportHeaderOf(), ...parts], {
      type: "text/csv;charset=utf-8",
    });
  }

  return { append, toFile };
}

// 無効になった実行は次の取得を始めずに終える。その戻り値は画面が捨てる。
async function exportRounds(
  fetching: Fetching,
  request: RoundExportRequest,
): Promise<FetchResult<Blob | null>> {
  const { condition, exclusions, isCurrent, onProgress } = request;
  const size = PAGE_SIZE[condition.unit];
  // 項目を持ち続けないよう、応答は1つの変数に上書きする。
  let page = await fetching.fetchExportPage(condition, null, size);
  if (page.status !== "ok") return page;
  if (exclusions === null || !isCurrent()) return failed;
  const faces = await fetching.fetchTargetFaces();
  if (faces.status !== "ok") return faces;
  const { ids } = page.data;
  const csv = createCsvParts(request, exclusions, faces.data);
  csv.append(page.data.items);
  for (let received = size; received < ids.length; received += size) {
    if (!isCurrent()) return failed;
    onProgress(Math.floor((received * 100) / ids.length));
    const next = ids.slice(received, received + size);
    page = await fetching.fetchExportPage(condition, next, size);
    if (page.status !== "ok") return page;
    csv.append(page.data.items);
  }
  return { status: "ok", data: csv.toFile() };
}

export function createRoundExport({
  fetching,
}: {
  fetching: Fetching;
}): RoundExport {
  return { exportRounds: (request) => exportRounds(fetching, request) };
}
