import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { Team } from "../domain/team";
import { TeamMemberList } from "./team-member-list";

const t = translatorFor("teams");

// 自分(user-1。佐藤)のほか、メンバーの鈴木(user-2)と、管理者の高橋(user-3)がいるチーム。
const team: Team = {
  id: "team-1",
  name: "朝練",
  inviteCode: null,
  members: [
    { userId: "user-1", name: "佐藤", role: "admin" },
    { userId: "user-2", name: "鈴木", role: "member" },
    { userId: "user-3", name: "高橋", role: "admin" },
  ],
};

function setup(options: { selfId?: string; busy?: boolean } = {}) {
  const handlers = {
    onChangeRole: vi.fn(),
    onDemoteSelf: vi.fn(),
    onRemove: vi.fn(),
  };
  render(
    <TeamMemberList
      team={team}
      selfId={options.selfId ?? "user-1"}
      busy={options.busy ?? false}
      {...handlers}
    />,
    { wrapper: IntlTestProvider },
  );
  return { ...handlers, user: userEvent.setup() };
}

const row = (name: string) =>
  screen
    .getAllByRole("listitem")
    .find((item) => item.textContent?.includes(name)) as HTMLElement;
// 行の権限の選択欄。今の権限を表示していることも確かめる。
const roleTrigger = (name: string, role: string) => {
  const trigger = within(row(name)).getByRole("combobox", {
    name: t("memberRoleLabel"),
  });
  expect(trigger).toHaveTextContent(role);
  return trigger;
};
const menuTrigger = (name: string) =>
  within(row(name)).getByRole("button", { name: t("memberMenuLabel") });

describe("TeamMemberList", () => {
  describe("権限の表示", () => {
    it("全ての行に権限の文字を出す", () => {
      // Given

      // When
      setup();

      // Then
      expect(row("佐藤")).toHaveTextContent(t("memberRole.admin"));
      expect(row("鈴木")).toHaveTextContent(t("memberRole.member"));
      expect(row("高橋")).toHaveTextContent(t("memberRole.admin"));
    });

    it("管理者が見ると、権限は全ての行(自分を含む)で、今の権限を表示する押せる選択欄である", () => {
      // Given

      // When
      setup();

      // Then
      for (const [name, role] of [
        ["佐藤", t("memberRole.admin")],
        ["鈴木", t("memberRole.member")],
        ["高橋", t("memberRole.admin")],
      ]) {
        expect(roleTrigger(name, role)).toBeEnabled();
      }
    });

    it("メンバーが見ると、権限は文字だけで、トリガーもメニューも空き箱もない", () => {
      // Given

      // When
      setup({ selfId: "user-2" });

      // Then
      expect(screen.queryByRole("button")).toBeNull();
      expect(screen.queryByRole("combobox")).toBeNull();
      expect(document.querySelector("[aria-hidden='true']")).toBeNull();
      expect(row("鈴木")).toHaveTextContent(t("memberRole.member"));
    });

    it("選択欄を押すと、管理者とメンバーの2つの選択肢が出て、今の権限だけが選ばれている", async () => {
      // Given
      const { user } = setup();

      // When
      await user.click(roleTrigger("鈴木", t("memberRole.member")));

      // Then
      const options = await screen.findAllByRole("option");
      expect(options.map((option) => option.textContent)).toEqual([
        t("memberRole.admin"),
        t("memberRole.member"),
      ]);
      expect(
        options.map((option) => option.getAttribute("aria-selected")),
      ).toEqual(["false", "true"]);
    });
  });

  describe("権限の切り替え", () => {
    it("ほかのメンバーを管理者にすると、その利用者と権限を渡す", async () => {
      // Given
      const { user, onChangeRole } = setup();
      await user.click(roleTrigger("鈴木", t("memberRole.member")));

      // When
      await user.click(
        await screen.findByRole("option", { name: t("memberRole.admin") }),
      );

      // Then
      expect(onChangeRole).toHaveBeenCalledExactlyOnceWith("user-2", "admin");
    });

    it("ほかの管理者をメンバーにすると、その利用者と権限を渡す", async () => {
      // Given
      const { user, onChangeRole, onDemoteSelf } = setup();
      await user.click(roleTrigger("高橋", t("memberRole.admin")));

      // When
      await user.click(
        await screen.findByRole("option", { name: t("memberRole.member") }),
      );

      // Then
      expect(onChangeRole).toHaveBeenCalledExactlyOnceWith("user-3", "member");
      expect(onDemoteSelf).not.toHaveBeenCalled();
    });

    it("今の権限と同じ項目を選んでも、何も渡さない", async () => {
      // Given
      const { user, onChangeRole, onDemoteSelf } = setup();
      await user.click(roleTrigger("鈴木", t("memberRole.member")));

      // When
      await user.click(
        await screen.findByRole("option", { name: t("memberRole.member") }),
      );

      // Then
      expect(onChangeRole).not.toHaveBeenCalled();
      expect(onDemoteSelf).not.toHaveBeenCalled();
    });

    it("自分(管理者)をメンバーにすると、権限の変更ではなく、自分をメンバーにする確認を呼ぶ", async () => {
      // Given
      const { user, onChangeRole, onDemoteSelf } = setup();
      await user.click(roleTrigger("佐藤", t("memberRole.admin")));

      // When
      await user.click(
        await screen.findByRole("option", { name: t("memberRole.member") }),
      );

      // Then
      expect(onDemoteSelf).toHaveBeenCalledTimes(1);
      expect(onChangeRole).not.toHaveBeenCalled();
    });
  });

  describe("メニュー", () => {
    it("管理者が見る自分以外の行には、「チームから除外」だけのメニューがある", async () => {
      // Given
      const { user } = setup();

      // When
      await user.click(menuTrigger("鈴木"));

      // Then
      const items = await screen.findAllByRole("menuitem");
      expect(items.map((item) => item.textContent)).toEqual([
        t("removeMember"),
      ]);
    });

    it("自分の行には、メニューの代わりに、読み上げとフォーカスの対象にならない空き箱がある", () => {
      // Given

      // When
      setup();

      // Then
      expect(
        within(row("佐藤")).queryByRole("button", {
          name: t("memberMenuLabel"),
        }),
      ).toBeNull();
      // 行の右端(権限の右)の要素。
      const end = (name: string) =>
        row(name).lastElementChild?.lastElementChild;
      expect(end("佐藤")).toHaveAttribute("aria-hidden", "true");
      expect(end("鈴木")).toBe(menuTrigger("鈴木"));
    });

    it("「チームから除外」を選ぶと、その利用者を渡す", async () => {
      // Given
      const { user, onRemove } = setup();
      await user.click(menuTrigger("鈴木"));

      // When
      await user.click(
        await screen.findByRole("menuitem", { name: t("removeMember") }),
      );

      // Then
      expect(onRemove).toHaveBeenCalledExactlyOnceWith("user-2");
    });
  });

  describe("処理中", () => {
    it("処理中は、全ての権限の選択欄とメニューのトリガーが開けない", () => {
      // Given

      // When
      setup({ busy: true });

      // Then
      for (const control of [
        ...screen.getAllByRole("combobox"),
        ...screen.getAllByRole("button"),
      ]) {
        expect(control).toBeDisabled();
      }
    });
  });

  describe("人数", () => {
    it.each([
      ["管理者", "user-1"],
      ["メンバー", "user-2"],
    ])(
      "%sが見ても、見出し「メンバー」と同じ見出し行に、メンバー一覧の件数を出す",
      (_name, selfId) => {
        // Given

        // When
        setup({ selfId });

        // Then
        const heading = screen.getByRole("heading", { name: t("members") });
        const count = t("memberCount", { count: "3" });
        expect(heading.parentElement).toHaveTextContent(count);
        expect(heading.parentElement).not.toBe(heading.closest("section"));
      },
    );
  });
});
