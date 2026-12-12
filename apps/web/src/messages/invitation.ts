// 文言の一覧(名前空間: invitation)。招待と参加に共通の文言。
export const invitation = {
  codeLabel: "招待コード",
  codeRequired: "招待コードを入力してください。",
  next: "次へ",
  issue: "招待コードを発行",
  invalidate: "無効化",
  shareLink: "招待リンクを共有",
  qrLabel: "招待リンクのQRコード",
  join: "参加",
  unmatched: "招待コードが正しくないか、無効になっています。",
  issueFailed: "招待コードの発行に失敗しました。",
  invalidateFailed: "招待コードの無効化に失敗しました。",
  joinFailed: "参加に失敗しました。",
  periodLabel: "有効期間",
  period: {
    hour: "1時間",
    day: "24時間",
    week: "7日間",
    month: "30日間",
    unlimited: "無期限",
  },
  validUntil: "{date}まで有効",
} as const;
