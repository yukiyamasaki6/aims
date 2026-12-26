// 運営からのお知らせ。重要度は表示の強さと順序、恒久性は閉じた後の扱いを決める独立の属性。
// `publishedAt`は発行日時(ISO、秒まで)で、表示と識別を兼ねる。
export type Notice = {
  publishedAt: string;
  importance: "important" | "normal";
  persistence: "permanent" | "temporary";
  body: string;
};

// 保存されている閉じた状態。一時は端末、恒久はタブ・PWAの利用の間だけ保つ。値は`publishedAt`。
export type StoredClosed = {
  temporary: ReadonlySet<string>;
  permanent: ReadonlySet<string>;
};

// 発行日時の新しい順に並べる(日時は`Date.parse`の値で比べる)。同じ日時は記述順。
export function newestFirst(notices: readonly Notice[]): Notice[] {
  return [...notices].sort(
    (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt),
  );
}

// 重要度が先、同じ重要度は発行日時の新しい順に並べる。
export function orderNotices(notices: readonly Notice[]): Notice[] {
  const sorted = newestFirst(notices);
  return [
    ...sorted.filter((notice) => notice.importance === "important"),
    ...sorted.filter((notice) => notice.importance === "normal"),
  ];
}

// 閉じていない先頭のお知らせ。保存した閉じた状態は、そのお知らせの`persistence`に合う方だけを見る。
export function pickVisible(
  notices: readonly Notice[],
  stored: StoredClosed,
): Notice | undefined {
  return orderNotices(notices).find(
    (notice) => !stored[notice.persistence].has(notice.publishedAt),
  );
}
