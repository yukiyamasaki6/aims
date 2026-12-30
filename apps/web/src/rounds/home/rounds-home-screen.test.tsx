import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { InvitationProvider } from "@/invitation";
import { createFakeBrowserInvitation } from "@/invitation/browser-invitation-test-helpers";
import { ProfileProvider } from "@/profile";
import { createProfileRig } from "@/profile/profile-test-helpers";
import { roundPath } from "@/routes";
import { AppLinkProvider } from "@/shell";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import { RoundRecordsProvider } from "../ledger";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  createRecordsHarness,
  OTHER_USER,
  USER,
} from "../ledger/round-records-test-helpers";
import { MembershipProvider } from "../membership";
import {
  createMembershipHarness,
  openRound,
} from "../membership/membership-test-helpers";
import { SheetReadingProvider } from "../sheet-reading";
import { createFakeSheetReading } from "../sheet-reading/sheet-reading-test-helpers";
import { type RoundStart, RoundStartProvider } from "../start";
import { RoundsHomeScreen } from "./rounds-home-screen";

const t = translatorFor("rounds");
const sharedText = translatorFor("shared");

beforeEach(async () => {
  await resetIndexedDb();
});

type Harness = Awaited<ReturnType<typeof createMembershipHarness>>;

// 記録の持ち主(実物)と所有者の操作(実物。データベースの接続は偽物)の文脈で、ホームを描く。
function renderHome(
  harness: Pick<Harness, "records" | "membership">,
  go = createFakePageNavigation().go,
  profileRig = createProfileRig(),
  recentActivity?: ReactNode,
) {
  const browser = createFakeBrowserInvitation();
  browser.navigation.go = go;
  const user = userEvent.setup();
  render(
    <IntlTestProvider>
      <ProfileProvider profile={profileRig.profile}>
        <RoundRecordsProvider records={harness.records}>
          <MembershipProvider membership={harness.membership}>
            <RoundStartProvider start={{} as RoundStart}>
              <SheetReadingProvider reading={createFakeSheetReading()}>
                <AppLinkProvider follow={vi.fn()}>
                  <InvitationProvider
                    invitation={browser.invitation}
                    navigation={browser.navigation}
                  >
                    <RoundsHomeScreen recentActivity={recentActivity} />
                  </InvitationProvider>
                </AppLinkProvider>
              </SheetReadingProvider>
            </RoundStartProvider>
          </MembershipProvider>
        </RoundRecordsProvider>
      </ProfileProvider>
    </IntlTestProvider>,
  );
  return user;
}

// 端末で始めた、名前を付けた入力中のラウンド。
function createRound(harness: Harness, name: string, roundDate: string) {
  const { roundId } = harness.records.create({ preset: null, roundDate });
  harness.records.changeConfig(roundId, { name });
  return roundId;
}

// カードの詳細へのリンクの、並びの順の行き先。
function cardHrefs() {
  return within(screen.getByRole("list"))
    .getAllByRole("link")
    .map((link) => link.getAttribute("href"));
}

async function openCardMenu(
  user: ReturnType<typeof userEvent.setup>,
  testId: "round-delete" | "round-leave",
) {
  await user.click(screen.getByTestId("round-menu-trigger"));
  await user.click(await screen.findByTestId(testId));
  return screen.findByRole("dialog");
}

describe("RoundsHomeScreen", () => {
  describe("コードで参加する入口", () => {
    const invitationText = translatorFor("invitation");

    it("入力欄に貼り付けた小文字とハイフンの入るコードを、入力のまま参加の画面へ進み、参加はしない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const { go } = createFakePageNavigation();
      const user = renderHome(harness, go);
      await user.click(screen.getByRole("button", { name: t("joinRound") }));
      const dialog = await screen.findByRole("dialog", {
        name: t("joinRound"),
      });
      await user.type(
        within(dialog).getByRole("textbox", {
          name: invitationText("codeLabel"),
        }),
        "abcd-oil1-efgh",
      );

      // When
      await user.click(
        within(dialog).getByRole("button", { name: invitationText("next") }),
      );

      // Then
      expect(go).toHaveBeenCalledExactlyOnceWith(
        "/rounds/join?invite=abcd-oil1-efgh",
      );
      expect(harness.rpc).not.toHaveBeenCalled();
    });
  });

  describe("コードで参加する入口(ユーザー名が未設定)", () => {
    const invitationText = translatorFor("invitation");

    it("コードの入力をすぐ開き、名前を読まず求めずに参加の画面へ進む", async () => {
      // Given
      const harness = await createMembershipHarness();
      const { go } = createFakePageNavigation();
      const profileRig = createProfileRig(null);
      const user = renderHome(harness, go, profileRig);
      await user.click(screen.getByRole("button", { name: t("joinRound") }));
      const dialog = screen.getByRole("dialog", { name: t("joinRound") });
      await user.type(
        within(dialog).getByRole("textbox", {
          name: invitationText("codeLabel"),
        }),
        "abcd",
      );

      // When
      await user.click(
        within(dialog).getByRole("button", { name: invitationText("next") }),
      );

      // Then
      expect(go).toHaveBeenCalledExactlyOnceWith("/rounds/join?invite=abcd");
      expect(screen.queryByText(t("nameSetupForJoin"))).toBeNull();
      expect(profileRig.select).not.toHaveBeenCalled();
    });
  });

  describe("入力中のラウンドの表示", () => {
    it("端末の入力中のラウンドをカードで出し、見出しと開始の入口を出す", async () => {
      // Given
      const harness = await createMembershipHarness();
      createRound(harness, "前の練習", "2026-12-01");
      createRound(harness, "今日の練習", "2026-12-10");

      // When
      renderHome(harness);

      // Then
      expect(
        screen.getByRole("heading", { level: 1, name: t("homeTitle") }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { name: t("homeInProgressHeading") }),
      ).toBeInTheDocument();
      expect(cardHrefs()).toHaveLength(2);
      expect(screen.getByTestId("new-round-fab")).toHaveTextContent(
        t("newRoundLabel"),
      );
    });

    it("渡された最近の活動を、入力中のラウンドの後に出す", async () => {
      // Given
      const harness = await createMembershipHarness();
      createRound(harness, "今日の練習", "2026-12-10");

      // When
      renderHome(harness, undefined, undefined, <p>最近の活動の内容</p>);

      // Then
      expect(
        screen
          .getByRole("list")
          .compareDocumentPosition(screen.getByText("最近の活動の内容")),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it("端末の記録で未送信の変更を重ねた区分と天気を、カードに出す", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = createRound(harness, "大会", "2026-12-10");
      harness.records.changeConfig(roundId, {
        category: "match",
        weather: "light_rain",
      });

      // When
      renderHome(harness);

      // Then
      const card = screen.getByText("大会").closest("li");
      expect(card).toHaveTextContent(t("categoryOption.match"));
      expect(card).toHaveTextContent(t("weatherOption.light_rain"));
    });

    it("端末の入力中の近射を、端末で数えた射数のカードで出す", async () => {
      // Given
      const harness = await createMembershipHarness();
      const { roundId } = harness.records.create({
        mode: "blank_bale",
        roundDate: "2026-12-10",
      });
      harness.records.changeConfig(roundId, { arrowCount: 25 });

      // When
      renderHome(harness);

      // Then
      const [card] = within(screen.getByRole("list")).getAllByRole("listitem");
      expect(card).toHaveTextContent(t("arrowCountUnit", { count: "25" }));
    });

    it("入力中が0件なら、入力中のラウンドが無いことを示し、開始の入口は出す", async () => {
      // Given
      const harness = await createMembershipHarness();

      // When
      renderHome(harness);

      // Then
      expect(screen.getByText(t("homeEmpty"))).toBeInTheDocument();
      expect(screen.queryByRole("list")).not.toBeInTheDocument();
      expect(screen.getByTestId("new-round-fab")).toBeInTheDocument();
    });

    it("端末の記録をまだ読んでいなければ、見出しと開始の入口だけを出し、カードも0件の文も出さない", async () => {
      // Given
      const ledger = createRecordsHarness();
      const { membership } = await createMembershipHarness();

      // When
      renderHome({ records: ledger.records, membership });

      // Then
      expect(
        screen.getByRole("heading", { name: t("homeInProgressHeading") }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("list")).not.toBeInTheDocument();
      expect(screen.queryByText(t("homeEmpty"))).not.toBeInTheDocument();
      expect(screen.getByTestId("new-round-fab")).toBeInTheDocument();
    });

    it("描いても購読しても、ラウンドの取得を起こさない", async () => {
      // Given
      const harness = await createMembershipHarness();
      createRound(harness, "今日の練習", "2026-12-10");
      // 始動時の一括の取得は、描画の前に済ませる。
      await harness.fetch.bulk.requested();
      const before = {
        single: harness.fetch.single.log.length,
        bulk: harness.fetch.bulk.log.length,
      };

      // When
      renderHome(harness);
      // 描画で起きる取得は、端末の保存を読んだ後に始まる。後から読み始めた保存の読み込みの完了は、それより後になる。
      await harness.storage.load(USER);

      // Then
      expect(harness.fetch.single.log).toHaveLength(before.single);
      expect(harness.fetch.bulk.log).toHaveLength(before.bulk);
    });

    it("端末の一覧が変わると、描き直す", async () => {
      // Given
      const harness = await createMembershipHarness();
      renderHome(harness);

      // When
      const roundId = createRound(harness, "今日の練習", "2026-12-10");

      // Then
      await waitFor(() => expect(cardHrefs()).toEqual([roundPath(roundId)]));
    });
  });

  describe("カードからの削除", () => {
    it("確認すると、記録の持ち主へ削除を渡し、送信を待たずに確認を閉じ、カードが消える", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = createRound(harness, "今日の練習", "2026-12-10");
      const user = renderHome(harness);
      const dialog = await openCardMenu(user, "round-delete");

      // When
      await user.click(
        within(dialog).getByRole("button", {
          name: sharedText("confirmDelete"),
        }),
      );

      // Then
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(harness.records.round(roundId).kind).toBe("gone");
      expect(screen.getByText(t("homeEmpty"))).toBeInTheDocument();
    });
  });

  describe("カードからラウンドを抜ける", () => {
    it("確認して抜けられると、移らずにホームに留まり、確認を閉じてカードが消える", async () => {
      // Given
      const harness = await createMembershipHarness();
      await openRound(harness, [USER, OTHER_USER]);
      const user = renderHome(harness);
      const dialog = await openCardMenu(user, "round-leave");

      // When
      await user.click(
        within(dialog).getByRole("button", { name: t("membersLeaveSubmit") }),
      );

      // Then
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(harness.called()).toContain("split_round");
      expect(screen.getByText(t("homeEmpty"))).toBeInTheDocument();
    });
  });
});
