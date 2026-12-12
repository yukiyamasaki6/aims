// 利用規約とプライバシーポリシーの版の規則。版の識別子は施行日(`YYYY-MM-DD`、日本時間の日付)で、本文のファイル名(`<版>.md`)が持つ。

// 文書の種類。本文の置き場のディレクトリ名と、URLの区切りに同じ。
export type LegalKind = "terms" | "privacy";

const VERSION_FILE_NAME = /^(\d{4})-(\d{2})-(\d{2})\.md$/;

// 日本時間の時差(ミリ秒)。
const JAPAN_OFFSET_MS = 9 * 60 * 60 * 1000;

// 本文のファイル名の一覧から、版を新しい順に返す。名前が実在する日付の`YYYY-MM-DD.md`でないファイルは無視する。
export function legalVersionsOf(fileNames: readonly string[]): string[] {
  return fileNames
    .flatMap((name) => {
      const match = VERSION_FILE_NAME.exec(name);
      if (match === null) return [];
      const [, year, month, day] = match;
      const version = `${year}-${month}-${day}`;
      // 実在しない日付(2月30日など)は翌月へ繰り越されるため、書き戻すと一致しない。
      const date = new Date(
        Date.UTC(Number(year), Number(month) - 1, Number(day)),
      );
      return date.toISOString().slice(0, 10) === version ? [version] : [];
    })
    .sort()
    .reverse();
}

// 時刻の、日本時間の日付(`YYYY-MM-DD`)。
export function japanDateOf(now: Date): string {
  return new Date(now.getTime() + JAPAN_OFFSET_MS).toISOString().slice(0, 10);
}

// 版の区別。現行版、施行日が到来していない版、現行版より前の版。
type LegalVersionStatus = "current" | "upcoming" | "past";

// 施行日の後に出す、版の案内。
export type LegalVersionNotice =
  // 現行版の画面で、施行日が到来していない版がある。版は、そのうち最も早く施行される版。
  | { kind: "revision"; version: string }
  // 施行日が到来していない版の画面。
  | { kind: "upcoming"; version: string }
  // 現行版より前の版の画面。
  | { kind: "past" };

// 改定履歴の1行。
export type LegalHistoryEntry = { version: string; status: LegalVersionStatus };

// 文書の画面に出す版と、施行日の後の案内、本文の後の改定履歴。
export type LegalPageView = {
  version: string;
  notice: LegalVersionNotice | null;
  // 全ての版の新しい順。版が1つのときは空。
  history: LegalHistoryEntry[];
};

function statusOf(
  version: string,
  current: string | null,
  today: string,
): LegalVersionStatus {
  if (version > today) return "upcoming";
  return version === current ? "current" : "past";
}

// 文書の画面の表示。`versions`は全ての版、`today`は日本時間の今日、`requested`は版のURLの版(現行版の画面ではnull)。
// 現行版は、施行日が`today`以前の版のうち最新の版で、施行日の当日から現行になる。
// 画面に出す版が無い(現行版の画面で現行版が無い、またはURLの版が一覧に無い)ときはnull。
export function legalPageViewOf(
  versions: readonly string[],
  today: string,
  requested: string | null,
): LegalPageView | null {
  const sorted = [...versions].sort().reverse();
  const current = sorted.find((version) => version <= today) ?? null;
  const version = requested ?? current;
  if (version === null || !sorted.includes(version)) return null;
  return {
    version,
    notice: noticeOf(sorted, current, today, requested),
    history:
      sorted.length < 2
        ? []
        : sorted.map((item) => ({
            version: item,
            status: statusOf(item, current, today),
          })),
  };
}

function noticeOf(
  sorted: readonly string[],
  current: string | null,
  today: string,
  requested: string | null,
): LegalVersionNotice | null {
  if (requested === null) {
    const next = sorted.findLast((item) => item > today);
    return next === undefined ? null : { kind: "revision", version: next };
  }
  const status = statusOf(requested, current, today);
  if (status === "upcoming") return { kind: "upcoming", version: requested };
  return status === "past" ? { kind: "past" } : null;
}
