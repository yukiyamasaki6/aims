import type { FetchResult } from "@/shared/fetching/fetch-result";
import type { HistoryInput } from "../domain/history-view-state";
import {
  type RoundExportItem,
  roundExportHeaderOf,
  roundExportItemCsvOf,
} from "../domain/round-export";
import type { TargetFaceOption } from "../domain/target-face";
import type { RoundFetching } from "./round-fetching";

// 1回に受け取るラウンドの件数。
const PAGE_SIZE = 500;

type RoundExportRequest = {
  input: HistoryInput;
  isCurrent: () => boolean;
};

export type RoundExport = {
  // 成功の値はCSVのファイルで、対象0件はnull。
  exportRounds(request: RoundExportRequest): Promise<FetchResult<Blob | null>>;
};

type Fetching = Pick<RoundFetching, "fetchExportPage" | "fetchTargetFaces">;

const failed = { status: "error" } as const;

// 受け取ったラウンドを、1回分ごとのCSVの断片にする。ラウンドと行は持ち続けない。
function createCsvParts(faces: readonly TargetFaceOption[]) {
  const targetFaces = new Map(faces.map((face) => [face.id, face]));
  let roundNumber = 0;
  const parts: Blob[] = [];

  function append(items: readonly RoundExportItem[]) {
    let text = "";
    for (const item of items) {
      roundNumber += 1;
      text += roundExportItemCsvOf({ item, roundNumber, targetFaces });
    }
    parts.push(new Blob([text]));
  }

  // 出すラウンドがなければファイルを作らない(対象0件)。
  function toFile(): Blob | null {
    if (roundNumber === 0) return null;
    return new Blob([roundExportHeaderOf(), ...parts], {
      type: "text/csv;charset=utf-8",
    });
  }

  return { append, toFile };
}

// 無効になった実行は次の取得を始めずに終える。その戻り値は画面が捨てる。
async function exportRounds(
  fetching: Fetching,
  { input, isCurrent }: RoundExportRequest,
): Promise<FetchResult<Blob | null>> {
  // 項目を持ち続けないよう、応答は1つの変数に上書きする。
  let page = await fetching.fetchExportPage(input, null, PAGE_SIZE);
  if (page.status !== "ok") return page;
  if (!isCurrent()) return failed;
  const faces = await fetching.fetchTargetFaces();
  if (faces.status !== "ok") return faces;
  const { ids } = page.data;
  const csv = createCsvParts(faces.data);
  csv.append(page.data.items);
  for (let received = PAGE_SIZE; received < ids.length; received += PAGE_SIZE) {
    if (!isCurrent()) return failed;
    const next = ids.slice(received, received + PAGE_SIZE);
    page = await fetching.fetchExportPage(input, next, PAGE_SIZE);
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
