import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  createProfileRig,
  PROFILE_FAILED,
} from "@/profile/profile-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import type { Membership } from "./membership";
import {
  createFakeMembership,
  renderWithMembership,
} from "./membership-test-helpers";
import { RoundJoinScreen } from "./round-join-screen";

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const t = translatorFor("rounds");
const sharedText = translatorFor("shared");
const profileText = translatorFor("profile");
const invitationText = translatorFor("invitation");

const CODE = "ABCD0111EFGH";

type Looked = Awaited<ReturnType<Membership["lookupInvite"]>>;
const UNMATCHED: Looked = { status: "ok", data: { matched: false } };
const found = (name: string): Looked => ({
  status: "ok",
  data: {
    matched: true,
    value: { name, date: "2026-10-01", ownerNames: ["佐藤", "鈴木"] },
  },
});

beforeEach(async () => {
  nav.search = `invite=${CODE}`;
  await resetIndexedDb();
});

const settle = () => act(async () => {});

async function show(
  options: {
    userName?: string | null;
    arrange?: (
      membership: ReturnType<typeof createFakeMembership>,
      profile: ReturnType<typeof createProfileRig>,
    ) => void;
  } = {},
) {
  const membership = createFakeMembership();
  membership.lookupInvite.mockResolvedValue(found("秋の記録会"));
  const profile = createProfileRig(
    options.userName === undefined ? "佐藤" : options.userName,
  );
  options.arrange?.(membership, profile);
  const view = await renderWithMembership(
    <RoundJoinScreen />,
    membership,
    profile,
  );
  await settle();
  return { ...view, membership, profile };
}

const joinButton = () =>
  screen.getByRole("button", { name: invitationText("join") });
const queryJoin = () =>
  screen.queryByRole("button", { name: invitationText("join") });
const userNameInput = () =>
  screen.getByRole("textbox", { name: profileText("userName") });
const queryUnmatched = () => screen.queryByText(invitationText("unmatched"));
const owners = () => ["佐藤", "鈴木"].join(t("historyOwnerSeparator"));

async function press(target: HTMLElement) {
  await userEvent.click(target);
  await settle();
}

async function setName(name: string) {
  await userEvent.type(userNameInput(), name);
  await press(screen.getByRole("button", { name: profileText("setupSubmit") }));
}

describe("RoundJoinScreen", () => {
  it("ラウンドの名前・日付・所有者名を示して「参加」を出し、押すまで参加しない", async () => {
    // Given

    // When
    const view = await show();

    // Then
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      t("joinRound"),
    );
    expect(screen.getByText("秋の記録会")).toBeInTheDocument();
    expect(screen.getByText("2026-10-01")).toBeInTheDocument();
    expect(screen.getByText(owners())).toBeInTheDocument();
    expect(screen.getByText(t("joinNote"))).toBeInTheDocument();
    expect(view.membership.lookupInvite).toHaveBeenCalledExactlyOnceWith(CODE);
    expect(view.membership.join).not.toHaveBeenCalled();
  });

  it("名前が空のラウンドは、代わりの表示を出す", async () => {
    // Given

    // When
    await show({
      arrange: (membership) => {
        membership.lookupInvite.mockResolvedValue(found(""));
      },
    });

    // Then
    expect(screen.getByText(t("joinNoName"))).toBeInTheDocument();
    expect(joinButton()).toBeEnabled();
  });

  it("「参加」で参加し、参加の画面を置き換えて、参加の直後の印を付けた詳細へ移り、詳細は取得しない", async () => {
    // Given
    const view = await show();

    // When
    await press(joinButton());

    // Then
    expect(view.membership.join).toHaveBeenCalledExactlyOnceWith(CODE);
    expect(view.follow).toHaveBeenCalledExactlyOnceWith(
      "/rounds/round-1?assign=1",
      true,
    );
    expect(view.membership.load).not.toHaveBeenCalled();
  });

  it("URLの招待コードは、正規化して照会する", async () => {
    // Given
    nav.search = "invite=abcd-oil1-efgh";

    // When
    const view = await show();

    // Then
    expect(view.membership.lookupInvite).toHaveBeenCalledExactlyOnceWith(CODE);
  });

  it.each([
    ["招待の指定が無い", ""],
    ["一致しないコード", "invite=ZZZZZZZZZZZZ"],
    ["空白だけ", "invite=%20%20%20"],
    ["ハイフンだけ", "invite=---"],
  ])(
    "%sなら、開いた時点で招待が使えないことを示し、ホームへの戻り先を出して「参加」を出さない",
    async (_name, search) => {
      // Given
      nav.search = search;
      const view = await show({
        arrange: (membership) => {
          membership.lookupInvite.mockResolvedValue(UNMATCHED);
        },
      });
      expect(screen.getByRole("alert")).toHaveTextContent(
        invitationText("unmatched"),
      );
      expect(queryJoin()).toBeNull();

      // When
      await press(screen.getByRole("link", { name: t("toHome") }));

      // Then
      expect(view.follow).toHaveBeenCalledExactlyOnceWith("/rounds", false);
      expect(view.membership.join).not.toHaveBeenCalled();
    },
  );

  describe("ユーザー名が未設定", () => {
    it.each([
      ["有効なコード", found("秋の記録会"), true],
      ["無効なコード", UNMATCHED, false],
    ])(
      "%sでも、名前の設定を先に出し、設定に成功してから照会して結果を出し、自動では参加しない",
      async (_name, looked, usable) => {
        // Given
        const view = await show({
          userName: null,
          arrange: (membership) => {
            membership.lookupInvite.mockResolvedValue(looked);
          },
        });
        expect(screen.getByText(t("nameSetupForJoin"))).toBeInTheDocument();
        expect(userNameInput()).toHaveValue("");
        expect(view.membership.lookupInvite).not.toHaveBeenCalled();
        expect(screen.queryByText("秋の記録会")).toBeNull();
        expect(queryUnmatched()).toBeNull();
        expect(queryJoin()).toBeNull();

        // When
        await setName("佐藤");

        // Then
        expect(view.membership.lookupInvite).toHaveBeenCalledExactlyOnceWith(
          CODE,
        );
        expect(queryJoin() !== null).toBe(usable);
        expect(queryUnmatched() === null).toBe(usable);
        expect(view.membership.join).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["空白だけの名前", "   "],
      ["保存の失敗", "佐藤"],
    ])("%sでは、名前の設定に留まり、照会しない", async (_name, value) => {
      // Given
      const view = await show({
        userName: null,
        arrange: (_membership, profile) => {
          profile.update.mockResolvedValue(PROFILE_FAILED);
        },
      });

      // When
      await setName(value);

      // Then
      expect(userNameInput()).toHaveValue(value);
      expect(view.membership.lookupInvite).not.toHaveBeenCalled();
      expect(queryJoin()).toBeNull();
    });

    it("ヘッダーの戻るは、照会も参加もせず、ホームへ移る", async () => {
      // Given
      const view = await show({ userName: null });

      // When
      await press(screen.getByRole("link", { name: t("back") }));

      // Then
      expect(view.follow).toHaveBeenCalledExactlyOnceWith("/rounds", false);
      expect(view.membership.lookupInvite).not.toHaveBeenCalled();
      expect(view.membership.join).not.toHaveBeenCalled();
    });
  });

  it("ユーザー名を読めなければ、失敗と再試行を出して照会せず、読めたら照会する", async () => {
    // Given
    const view = await show({
      arrange: (_membership, profile) => {
        profile.select.mockResolvedValueOnce(PROFILE_FAILED as never);
      },
    });
    expect(screen.getByText(sharedText("fetchFailed"))).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(view.membership.lookupInvite).not.toHaveBeenCalled();

    // When
    await press(screen.getByRole("button", { name: sharedText("fetchRetry") }));

    // Then
    expect(view.membership.lookupInvite).toHaveBeenCalledExactlyOnceWith(CODE);
    expect(joinButton()).toBeEnabled();
  });
});
