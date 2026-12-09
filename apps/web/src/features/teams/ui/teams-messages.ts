import type { TeamOperation, TeamRole } from "../domain/team";

// チームの画面の文言(名前空間: teams)。
export const teamsMessages = {
  ja: {
    title: "チーム",
    offline: "ネットワークに接続されていません",
    back: "戻る",
    notFound: "チームが見つかりません。",
    userName: "ユーザー名",
    userNamePlaceholder: "未設定",
    userNameStart: "交流を開始",
    userNameRequired: "ユーザー名を入力してください。",
    joinedTeamsHeading: "参加中のチーム",
    addTeam: "チームに参加",
    joinOtherTeam: "他のチームに参加",
    createOwnTeam: "自分でチームを作成",
    noTeams: "参加中のチームはありません",
    teamName: "チーム名",
    teamNameRequired: "チーム名を入力してください。",
    members: "メンバー",
    memberCount: "{count}人",
    memberMenuLabel: "メンバーのメニュー",
    memberRoleLabel: "権限",
    memberRole: { admin: "管理者", member: "メンバー" } satisfies Record<
      TeamRole,
      string
    >,
    removeMember: "チームから除外",
    inviteCode: "招待コード",
    inviteCodeRequired: "招待コードを入力してください。",
    inviteCodeIssue: "招待コードを発行",
    inviteCodeDelete: "無効化",
    deleteTeam: "チームを削除",
    leaveConfirm: "このチームから脱退しますか？",
    leaveConfirmSubmit: "脱退する",
    demoteSelfConfirm: "自分をメンバーにしますか？",
    demoteSelfConfirmSubmit: "メンバーにする",
    deleteTeamConfirm: "チームを削除しますか？",
    leaveTeam: "脱退",
    teamManagement: "チーム管理",
    close: "閉じる",
    operationFailure: {
      createTeam: "チームの作成に失敗しました。",
      joinTeam: "加入に失敗しました。",
      leaveTeam: "脱退に失敗しました。",
      rename: "変更に失敗しました。",
      changeMemberRole: "権限の変更に失敗しました。",
      removeMember: "メンバーの除外に失敗しました。",
      deleteTeam: "チームの削除に失敗しました。",
      issueInviteCode: "招待コードの発行に失敗しました。",
      deleteInviteCode: "招待コードの削除に失敗しました。",
    } satisfies Record<TeamOperation, string>,
    noMatchFailure: "招待コードが正しくないか、無効になっています。",
    soleAdminFailure: {
      leaveTeam:
        "管理者が自分1人のため、脱退できません。ほかのメンバーを管理者にしてください。",
      changeMemberRole:
        "管理者が自分1人のため、権限を変更できません。ほかのメンバーを管理者にしてください。",
    } satisfies Partial<Record<TeamOperation, string>>,
  },
} as const;
