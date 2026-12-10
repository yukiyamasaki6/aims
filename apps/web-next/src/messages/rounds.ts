// 文言の一覧(名前空間: rounds)。キーは、それを読む画面を積む段で足す。
export const rounds = {
  // 共通
  delete: "削除",
  back: "戻る",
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
} as const;
