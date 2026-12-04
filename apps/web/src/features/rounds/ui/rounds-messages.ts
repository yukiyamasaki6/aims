import type { DistanceConfigError } from "../domain/distance-config";
import type { FetchFailure, SignInFailure } from "../domain/fetch-status";
import type {
  HistoryDistanceError,
  HistoryRangeError,
  HistorySortDirection,
} from "../domain/history-view-state";
import type { RoundConfigError } from "../domain/round-config";
import type { BowTypeOption, FormatOption } from "../domain/round-constants";
import { NAME_MAX_LENGTH } from "../domain/round-constants";
import type { RoundMemberFailure } from "../domain/round-members";
import type { PlacementOption } from "../domain/target-face";
import type { PresetDeleteFailure } from "../domain/write-result";
import type { PresetDialogError } from "./save-preset-dialog-state";

// サインインが必要なときの文言。取得、開始、プリセットの保存と削除が共有する。
const signInFailureText = {
  unauthenticated: "サインインが必要です。",
} as const satisfies Record<SignInFailure, string>;

// roundsの画面の文言(名前空間: rounds)。結果の種類ごとの文言は、種類の値をキーにした入れ子の表に置く。
export const roundsMessages = {
  ja: {
    // 共通
    save: "保存",
    confirm: "確定",
    delete: "削除",
    back: "戻る",
    requiredMark: "*",
    // 取得の状態
    fetchLoading: "読み込み中",
    fetchOffline: "ネットワークに接続されていません",
    fetchRetry: "再試行",
    fetchFailure: {
      unauthenticated: signInFailureText.unauthenticated,
      failed: "読み込みに失敗しました。",
    } satisfies Record<FetchFailure, string>,
    // ホームと履歴
    homeTitle: "ホーム",
    historyTitle: "点数一覧",
    newRoundTitle: "ラウンドを開始",
    homeInProgressHeading: "入力中のラウンド",
    homeEmpty: "入力中のラウンドはありません",
    // 点数一覧のCSV出力
    exportAction: "CSV出力",
    exportDescription:
      "フィルターに一致する全ての記録を、CSVファイルで出力します。",
    exportStopNotice: "画面を閉じると出力は停止されます。",
    exportRun: "出力",
    exportProgress: "出力（{percent}%）",
    exportComplete: "出力が完了しました。",
    exportEmpty: "フィルターに一致する記録がありません。",
    exportFailed: "出力に失敗しました。",
    historyEmpty: "該当するラウンドがありません",
    historyEnd: "該当するラウンドは以上です",
    historyEndDistance: "該当する距離は以上です",
    historyFilterTitle: "フィルター",
    // 一覧の表示領域の最上部の帯の、適用中の条件のタグ。
    historyTagUnit: "距離表示",
    historyTagRange: "{from}~{to}",
    historyTagScore: "{score}点",
    historyTagRemove: "「{tag}」を外す",
    historyControlsApply: "検索",
    historyUnitLabel: "表示単位",
    historyUnitRound: "ラウンド",
    historyUnitDistance: "距離",
    historyDateDirection: {
      desc: "新しい順",
      asc: "古い順",
    } satisfies Record<HistorySortDirection, string>,
    historyScoreDirection: {
      desc: "高い順",
      asc: "低い順",
    } satisfies Record<HistorySortDirection, string>,
    historyFilterNone: "指定なし",
    historyFilterDateDirection: "日付順",
    historyFilterScoreDirection: "得点順",
    historyControlsReset: "リセット",
    historyFilterDateFrom: "開始日",
    historyFilterDateTo: "終了日",
    historyFilterScoreMin: "最低点",
    historyFilterScoreMax: "最高点",
    historyRangeError: {
      dateInvalid: "日付を正しく入力してください",
      dateOrder: "開始日は終了日以前にしてください",
      scoreInvalid: "点数は0以上の整数で入力してください",
      scoreOrder: "下限は上限以下にしてください",
    } satisfies Record<HistoryRangeError, string>,
    historyFilterTeam: "チーム",
    historyFilterUser: "ユーザー",
    historyFilterOwnersError: "ユーザーを選択してください",
    historyFilterOwnersCount: "{count}人選択中",
    historyFilterOwnersAll: "全員",
    historyOwnerSeparator: "、",
    historyFilterDistances: "ラウンド構成",
    historyFilterDistanceGroup: "距離構成",
    historyFilterDistance: "距離(m)",
    historyFilterArrowsPerEnd: "射数/エンド",
    historyFilterTarget: "的",
    historyFilterDistanceSelect: "距離を選択",
    historyDistanceAdd: "追加",
    historyDistanceDecide: "決定",
    historyDistanceEdit: "距離を編集",
    historyDistanceError: {
      distanceInvalid: "距離は1〜100の整数で入力してください",
      arrowsPerEndInvalid: "射数/エンドは1〜12の整数で入力してください",
    } satisfies Record<HistoryDistanceError, string>,
    // 点数カードの中央で、表示しきれない距離の数。
    historyDistancesRest: "+{count}",
    historyDistanceMarked: "{distance}m",
    newRoundLabel: "ラウンドを開始",
    roundMenuLabel: "ラウンドのメニュー",
    roundMenuLabelNamed: "「{name}」のメニュー",
    roundShareLabel: "ラウンドを共有",
    roundDelete: "ラウンドを削除",
    roundDeleteConfirm:
      "このラウンドを削除しますか？記録したスコアもすべて失われます。",
    roundDeleteConfirmNamed:
      "「{name}」を削除しますか？記録したスコアもすべて失われます。",
    detailNotFound: "ラウンドが見つかりません。",
    // 射手
    shooterLabel: "射手{number}",
    shooterLabelNamed: "射手{number} {name}",
    selfName: "自分",
    shooterSelectLabel: "記録する射手",
    shooterManage: "射手を登録",
    // 所有者
    membersTitle: "射手を登録",
    membersShooterColumn: "射手",
    membersColumn: "共有中",
    membersAdd: "追加",
    membersUnassigned: "未登録",
    membersRemoveNumber: "射手{number}の{name}の番号を外す",
    membersDragRole: "ドラッグできるタグ",
    membersDragInstructions:
      "スペースキーかEnterキーで持ち上げ、上下の矢印キーで射手のマスを選びます。右の矢印キーで「共有中」の列へ、左の矢印キーで射手のマスへ移り、もう一度スペースキーかEnterキーで置きます。Escキーで中止します。",
    membersDragStart: "{name}を持ち上げました。",
    membersDragOver: "{name}は射手{number}のマスの上にあります。",
    membersDragOverColumn: "{name}は「共有中」の列の上にあります。",
    membersDragOutside: "{name}は置ける場所の外にあります。",
    membersDragEnd: "{name}を射手{number}のマスに置きました。",
    membersDragEndColumn: "{name}を「共有中」の列に置きました。",
    membersDragCancel: "{name}の移動を中止しました。",
    // 共有設定
    membersShareTitle: "共有設定",
    membersBack: "射手を登録に戻る",
    membersShareNote:
      "・共有相手は、ラウンドの編集、共有相手の追加ができます。\n・ラウンドの削除、共有相手の削除はできません。\n・15分以内であれば共有を取り消すことができます。",
    membersShareList: "チームのメンバー",
    membersShare: "共有",
    membersShareNamed: "{name}と共有",
    membersUnshare: "共有取消",
    membersUnshareNamed: "{name}の共有取消",
    membersShared: "共有中",
    membersNoCandidates: "追加可能なメンバーがいません",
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
      refreshFailed: "ラウンドの取得に失敗しました。",
      unsent: "ラウンドがまだ送信されていないため、操作できません。",
      notOwner:
        "対象のユーザーとは共有していないため、射手の番号を変更できません。",
      leaveFailed: "ラウンドからの離脱に失敗しました。",
      soleOwner:
        "ほかに共有しているユーザーがいなくなったため、ラウンドから抜けられません。",
      unsentRecords:
        "このラウンドに未送信の記録があるため、抜けられません。送信が終わってから、もう一度操作してください。",
      cancelAdditionFailed: "共有の取り消しに失敗しました。",
      cancelNotOwner:
        "対象のユーザーとは共有していないため、共有を取り消せません。",
      cancelNotAdder:
        "自分が共有したユーザーではないため、共有を取り消せません。",
      cancelExpired: "共有から15分を過ぎたため、取り消せません。",
      addOwnerForbidden: "同じチームのメンバーではないため、共有できません。",
    } satisfies Record<RoundMemberFailure, string>,
    // ラウンドの作成とプリセット
    startNotice: "種別・弓種・距離は開始後に変更可能です。",
    startWithPreset: "「{name}」で開始",
    startWithoutPreset: "プリセット無しで開始",
    roundStartUnauthenticated: signInFailureText.unauthenticated,
    presetPersonal: "個人プリセット",
    presetPersonalEmpty: "プリセットとして保存すると、ここに表示されます。",
    presetGlobal: "公式プリセット",
    presetMenuLabel: "「{name}」のメニュー",
    presetDeleteConfirm: "「{name}」を削除しますか？",
    presetDeleteFailure: {
      ...signInFailureText,
      deleteFailed: "削除に失敗しました。",
    } satisfies Record<PresetDeleteFailure, string>,
    presetSaveTrigger: "プリセット保存",
    presetSaveTriggerShort: "プリセット",
    presetSaveTitle: "現在の構成をプリセットとして保存しますか？",
    presetName: "プリセット名",
    presetSaveFailure: {
      ...signInFailureText,
      saveFailed: "保存に失敗しました。",
      noDistances: "距離がないため、プリセットとして保存できません。",
      nameTooLong: `プリセット名は${NAME_MAX_LENGTH}文字以内で入力してください。`,
    } satisfies Record<PresetDialogError, string>,
    // 種別と弓種
    formatOption: {
      outdoor: "アウトドア",
      indoor: "インドア",
      field: "フィールド",
    } satisfies Record<FormatOption, string>,
    bowTypeOption: {
      recurve: "リカーブ",
      compound: "コンパウンド",
      barebow: "ベアボウ",
    } satisfies Record<BowTypeOption, string>,
    formatBowType: "{format} / {bowType}",
    // ラウンドの設定
    roundConfigName: "ラウンド名",
    roundNamePlaceholder: "ラウンド名",
    roundNameEdit: "ラウンド名を編集",
    roundNameEditNamed: "ラウンド名を編集: {name}",
    roundConfigDate: "実施日",
    roundConfigFormat: "種別",
    roundConfigBowType: "弓種",
    roundConfigError: {
      required: "実施日を入力してください。",
      unmarkedDistances:
        "Unmarkedの距離が残っているため、フィールド以外の種別には変更できません。先に各距離をMarkedに変更してください。",
    } satisfies Record<RoundConfigError, string>,
    // 距離
    addDistance: "距離を追加",
    distanceDelete: "距離を削除",
    distanceDeleteConfirm:
      "この距離にはすでにスコアが記録されています。削除するとスコアも失われます。削除しますか？",
    distanceLocked: "スコアが記録済みのため変更できません",
    distanceFieldDistance: "距離（m）",
    distanceFieldArrows: "射数/エンド",
    distanceFieldTotalEnds: "総エンド数",
    distanceTargetFace: "的",
    distanceMarkedToggle: "Marked / Unmarked",
    distanceMarked: "Marked",
    distanceUnmarked: "Unmarked",
    distanceEnds: "{arrowsPerEnd}射×{totalEnds}エンド",
    distanceArrowsPerEnd: "{arrowsPerEnd}射",
    distanceConfigError: {
      required: "距離を入力してください。",
      notPositiveInteger: "1以上の整数を入力してください。",
      tooLarge: "{max}以下の整数を入力してください。",
      shotsUnfit:
        "記録済みのスコアが失われるため、変更できません。先にスコアを削除してください。",
    } satisfies Record<DistanceConfigError, string>,
    // 的
    targetFaceName: "的",
    targetFaceMissing: "的データを取得できません",
    targetFaceSize: "{size}cm",
    targetFaceTrigger: "{name}（タップで変更）",
    targetFaceTriggerLocked: "{name}（スコア記録済みのため変更不可）",
    targetFaceTriggerMissing: "的データを取得できません（タップで変更）",
    targetFaceTriggerNone: "指定なし（タップで選択）",
    targetFaceDescription:
      "{format}、{size}cm、{bowTypes}、{scoring}、{placement}",
    targetFaceBowTypeSeparator: "・",
    targetFaceScoreRange: "{min}〜{max}点",
    targetFaceHasX: "Xあり",
    targetFaceTenRadius: "10点半径{radius}cm",
    targetFaceScoringSeparator: "、",
    targetFacePlacement: {
      single: "単一",
      triangle: "三角三つ目",
      vertical: "縦三つ目",
    } satisfies Record<PlacementOption, string>,
    targetFaceFilterNone: "指定なし",
    // スコア入力
    keypadClose: "テンキーを閉じる",
    keypadPanelClose: "テンキーパネルを閉じる",
    keypadUndo: "一つ戻る",
    keypadRedo: "一つ進む",
    keypadClear: "クリア",
    keypadClearKey: "C",
    emptyCell: "{number}射目、空",
    topScores: "{firstLabel}: {firstCount} / {secondLabel}: {secondCount}",
    roundTotal: "合計{total}",
    distanceSubtotal: "小計{total}",
    // 入力の完了
    completeRound: "入力を完了する",
    completeRoundConfirm: "完了する",
    completionConfirmation: {
      noRecords: "記録がありません。入力を完了しますか？",
      unfilledCells: "未入力のマスがあります。入力を完了しますか？",
    },
  },
} as const;
