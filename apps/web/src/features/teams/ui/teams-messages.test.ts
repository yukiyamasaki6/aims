import { describe, expect, it } from "vitest";
import { authMessages } from "@/features/auth/ui/auth-messages";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { teamsMessages } from "./teams-messages";

const t = translatorFor("teams");
const authText = translatorFor("auth");

// 値の文字列を、入れ子の奥まで集める。
function textsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value !== "object" || value === null) return [];
  return Object.values(value).flatMap(textsOf);
}

describe("チームの画面の文言", () => {
  it("権限と権限の操作の失敗の文言が、要件の表と一致する", () => {
    // Given

    // When
    const texts = [
      t("operationFailure.changeMemberRole"),
      t("operationFailure.removeMember"),
      t("noMatchFailure"),
      t("soleAdminFailure.leaveTeam"),
      t("soleAdminFailure.changeMemberRole"),
      t("removeMember"),
      t("memberRole.admin"),
      t("memberRole.member"),
      t("memberCount", { count: "3" }),
    ];

    // Then
    expect(texts).toEqual([
      "権限の変更に失敗しました。",
      "メンバーの除外に失敗しました。",
      "招待コードが正しくないか、無効になっています。",
      "管理者が自分1人のため、脱退できません。ほかのメンバーを管理者にしてください。",
      "管理者が自分1人のため、権限を変更できません。ほかのメンバーを管理者にしてください。",
      "チームから除外",
      "管理者",
      "メンバー",
      "3人",
    ]);
  });

  it("管理者が自分1人の拒否の文言は、チームを削除する案内を含まない", () => {
    // Given

    // When
    const texts = [
      t("soleAdminFailure.leaveTeam"),
      t("soleAdminFailure.changeMemberRole"),
    ];

    // Then
    for (const text of texts) {
      expect(text).not.toContain("チームを削除してください");
    }
  });

  it("一覧、追加、確認の文言が、要件の文字列と一致する", () => {
    // Given

    // When
    const texts = [
      t("joinedTeamsHeading"),
      t("noTeams"),
      t("addTeam"),
      t("joinOtherTeam"),
      t("createOwnTeam"),
      t("userNameStart"),
      t("userNameSetup"),
      t("teamManagement"),
      t("leaveTeam"),
      t("deleteTeam"),
      t("inviteCodeIssue"),
      t("inviteCodeDelete"),
      t("close"),
      t("leaveConfirm"),
      t("leaveConfirmSubmit"),
      t("demoteSelfConfirm"),
      t("demoteSelfConfirmSubmit"),
      t("deleteTeamConfirm"),
    ];

    // Then
    expect(texts).toEqual([
      "参加中のチーム",
      "参加中のチームはありません",
      "チームに参加",
      "他のチームに参加",
      "自分でチームを作成",
      "交流を開始",
      "チームに参加するにはユーザー名を設定してください",
      "チーム管理",
      "脱退",
      "チームを削除",
      "招待コードを発行",
      "無効化",
      "閉じる",
      "このチームから脱退しますか？",
      "脱退する",
      "自分をメンバーにしますか？",
      "メンバーにする",
      "チームを削除しますか？",
    ]);
  });

  it("チームとアカウントの文言のどの値にも、チームの権限としての「所有者」を含まない", () => {
    // Given

    // When
    const texts = [...textsOf(teamsMessages.ja), ...textsOf(authMessages.ja)];

    // Then
    expect(texts.filter((text) => text.includes("所有者"))).toEqual([]);
  });

  it("アカウント削除の拒否の文言は、管理者の名称で、チームを削除する案内を残す", () => {
    // Given

    // When
    const text = authText("failure.soleTeamAdmin");

    // Then
    expect(text).toBe(
      "管理者が自分1人のチームがあるため、アカウントを削除できません。ほかのメンバーを管理者にするか、チームを削除してください。",
    );
  });
});
