// 文言の一覧(名前空間: contact)。連絡先の操作の名称と、メール作成画面の件名・本文の定型。
export const contact = {
  footerLink: "お問い合わせ",
  bugAction: "不具合報告",
  requestAction: "改善要望",
  bugSubject: "【AIMS】不具合報告",
  requestSubject: "【AIMS】改善要望",
  bugWhatHeading: "【どのような不具合がありましたか？】",
  bugWhereHeading: "【どの画面で、どのような操作をしたときに起きましたか？】",
  bugInfoDivider: "――――――――――",
  bugInfoNotice:
    "以下の情報があると、不具合の確認や対応がしやすくなります。\n共有したくない情報があれば、削除してから送信してください。",
  versionLabel: "アプリのバージョン",
  userAgentLabel: "端末・ブラウザ",
  accountIdLabel: "アカウントID",
  unknown: "不明",
  none: "なし",
  requestInconvenienceHeading:
    "【使っていて不便に感じることや、気になる点はありますか？】",
  requestImprovementHeading:
    "【改善してほしい点や、追加してほしい機能はありますか？】",
} as const;
