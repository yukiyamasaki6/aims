// 文言の一覧(名前空間: rounds)。キーは、それを読む画面を積む段で足す。
export const rounds = {
  // 共通
  delete: "削除",
  back: "戻る",
  // ホーム
  homeTitle: "ホーム",
  homeInProgressHeading: "入力中のラウンド",
  homeEmpty: "入力中のラウンドはありません",
  newRoundLabel: "ラウンドを開始",
  // ラウンドの作成とプリセット
  newRoundTitle: "ラウンドを開始",
  startNotice: "種別・弓種・距離は開始後に変更可能です。",
  startWithPreset: "「{name}」で開始",
  startWithoutPreset: "プリセット無しで開始",
  presetPersonal: "個人プリセット",
  presetPersonalEmpty: "プリセットとして保存すると、ここに表示されます。",
  presetGlobal: "公式プリセット",
  presetMenuLabel: "「{name}」のメニュー",
  presetDeleteConfirm: "「{name}」を削除しますか？",
  presetDeleteFailed: "削除に失敗しました。",
  // 履歴(点数一覧)
  historyTitle: "点数一覧",
  historyEmpty: "該当するラウンドがありません",
  historyEnd: "以上です",
  // 点数一覧のCSV出力
  exportAction: "CSV出力",
  exportDescription: "該当する記録をダウンロードします。",
  exportRun: "CSVで出力",
  exportEmpty: "該当する記録がありません。",
  exportFailed: "出力に失敗しました。",
  // 履歴の条件(フィルター)
  historyFilterTitle: "フィルター",
  // 一覧の表示領域の最上部の、適用中の条件のタグ。
  historyTagUnit: "距離表示",
  historyTagRange: "{from}~{to}",
  historyTagRemove: "条件を外す",
  historyControlsApply: "検索",
  historyUnitLabel: "表示単位",
  historyUnitRound: "ラウンド",
  historyUnitDistance: "距離",
  historyDateDirection: {
    desc: "新しい順",
    asc: "古い順",
  },
  historyScoreDirection: {
    desc: "高い順",
    asc: "低い順",
  },
  historyFilterDateDirection: "日付順",
  historyFilterScoreDirection: "得点順",
  historyControlsReset: "リセット",
  historyFilterDateFrom: "開始日",
  historyFilterDateTo: "終了日",
  historyFilterDateOrderError: "開始日は終了日以前にしてください",
  historyFilterUser: "ユーザー",
  historyFilterOwnersError: "ユーザーを選択してください",
  historyFilterOwnersCount: "{count}人選択中",
  historyFilterOwnersAll: "全員",
  historyFilterDistances: "ラウンド構成",
  historyFilterDistanceGroup: "距離構成",
  historyFilterDistance: "距離(m)",
  historyFilterTarget: "的",
  historyFilterDistanceSelect: "距離を選択",
  historyDistanceDecide: "決定",
  historyDistanceError: "距離は1〜100の整数で入力してください",
  // 距離の追加(履歴のラウンド構成と、詳細)
  addDistance: "距離を追加",
  // 点数カード(ホームと履歴)
  historyFilterNone: "指定なし",
  historyFilterTeam: "チーム",
  // 点数カードの中央で、表示しきれない距離の数。
  historyDistancesRest: "+{count}",
  historyDistanceMarked: "{distance}m",
  roundMenuLabel: "ラウンドのメニュー",
  roundDeleteConfirm:
    "このラウンドを削除しますか？記録したスコアもすべて失われます。",
  roundDeleteConfirmNamed:
    "「{name}」を削除しますか？記録したスコアもすべて失われます。",
  // 射手
  shooterLabel: "射手{number}",
  selfName: "自分",
  // 所有者
  membersTitle: "射手を登録",
  membersShooterColumn: "射手",
  membersColumn: "共有中",
  membersAdd: "追加",
  membersUnassigned: "未登録",
  // ラウンド共有
  membersShareTitle: "ラウンド共有",
  membersShareNote:
    "・共有相手は、ラウンドの編集、共有相手の追加ができます。\n・ラウンドの削除、共有相手の削除はできません。\n・15分以内であれば共有を取り消すことができます。",
  membersShare: "共有",
  membersUnshare: "共有取消",
  membersShared: "共有中",
  membersNoTeam: "チームに参加していません",
  membersJoinTeam: "チームに参加",
  // ラウンドから抜ける
  membersLeave: "ラウンドから抜ける",
  membersLeaveConfirm:
    "このラウンドから抜けますか？抜けると、このラウンドを変更できなくなります。",
  membersLeaveSubmit: "抜ける",
  membersClose: "閉じる",
  membersFailure: {
    offline: "ネットワークに接続されていません",
    addOwnerFailed: "共有に失敗しました。",
    setNumberFailed: "射手の番号の変更に失敗しました。",
    unsent: "ラウンドがまだ送信されていないため、操作できません。",
    leaveFailed: "ラウンドからの離脱に失敗しました。",
    unsentRecords:
      "このラウンドに未送信の記録があるため、抜けられません。送信が終わってから、もう一度操作してください。",
    cancelAdditionFailed: "共有の取り消しに失敗しました。",
  },
  // 種別と弓種
  formatOption: {
    outdoor: "アウトドア",
    indoor: "インドア",
    field: "フィールド",
  },
  bowTypeOption: {
    recurve: "リカーブ",
    compound: "コンパウンド",
    barebow: "ベアボウ",
  },
  formatBowType: "{format} / {bowType}",
  roundConfigFormat: "種別",
  roundConfigBowType: "弓種",
  // 距離
  distanceMarked: "Marked",
  distanceUnmarked: "Unmarked",
  distanceEnds: "{arrowsPerEnd}射×{totalEnds}エンド",
  // 的
  targetFaceName: "的",
  targetFaceMissing: "的データを取得できません",
  targetFaceSize: "{size}cm",
  targetFaceFilterNone: "指定なし",
  // 詳細(スコアカード)
  confirm: "確定",
  requiredMark: "*",
  historyOwnerSeparator: "、",
  roundShareLabel: "ラウンドを共有",
  roundDelete: "ラウンドを削除",
  detailNotFound: "ラウンドが見つかりません。",
  shooterLabelNamed: "射手{number} {name}",
  shooterSelectLabel: "記録する射手",
  shooterManage: "射手を登録",
  presetSaveTriggerShort: "プリセット",
  presetSaveConfirm: "プリセットを保存",
  presetName: "プリセット名",
  presetSaveFailure: {
    saveFailed: "保存に失敗しました。",
    noDistances: "距離がないため、プリセットとして保存できません。",
    nameTooLong: "プリセット名は{max}文字以内で入力してください。",
  },
  roundName: "ラウンド名",
  roundConfigDate: "実施日",
  roundConfigError: {
    required: "実施日を入力してください。",
    unmarkedDistances:
      "Unmarkedの距離が残っているため、フィールド以外の種別には変更できません。先に各距離をMarkedに変更してください。",
  },
  distanceDelete: "距離を削除",
  distanceDeleteConfirm:
    "この距離にはすでにスコアが記録されています。削除するとスコアも失われます。削除しますか？",
  distanceLocked: "スコアが記録済みのため変更できません",
  distanceFieldDistance: "距離（m）",
  distanceFieldArrows: "射数/エンド",
  distanceFieldTotalEnds: "総エンド数",
  distanceTargetFace: "的",
  distanceMarkedToggle: "Marked / Unmarked",
  distanceConfigError: {
    required: "距離を入力してください。",
    notPositiveInteger: "1以上の整数を入力してください。",
    tooLarge: "{max}以下の整数を入力してください。",
    shotsUnfit:
      "記録済みのスコアが失われるため、変更できません。先にスコアを削除してください。",
  },
  keypadClose: "テンキーを閉じる",
  keypadUndo: "一つ戻る",
  keypadRedo: "一つ進む",
  keypadClear: "クリア",
  keypadClearKey: "C",
  topScores: "{firstLabel}: {firstCount} / {secondLabel}: {secondCount}",
  scoreAverage: "平均{average}",
  roundTotal: "合計{total}",
  distanceSubtotal: "小計{total}",
  completeRound: "入力を完了する",
  completeRoundConfirm: "完了する",
  completionConfirmation: {
    noRecords: "記録がありません。入力を完了しますか？",
    unfilledCells: "未入力のマスがあります。入力を完了しますか？",
  },
} as const;
