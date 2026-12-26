import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { createProfileRig } from "@/profile/profile-test-helpers";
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
const invitationText = translatorFor("invitation");

const CODE = "ABCD0111EFGH";

type Looked = Awaited<ReturnType<Membership["lookupInvite"]>>;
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
    CODE,
  );
  await settle();
  return { ...view, membership, profile };
}

const joinButton = () =>
  screen.getByRole("button", { name: invitationText("join") });
const owners = () => ["佐藤", "鈴木"].join(t("historyOwnerSeparator"));

async function press(target: HTMLElement) {
  await userEvent.click(target);
  await settle();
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
    expect(view.browser.navigation.replace).toHaveBeenCalledExactlyOnceWith(
      "/rounds/round-1?assign=1",
    );
    expect(view.membership.load).not.toHaveBeenCalled();
  });

  it("ユーザー名が未設定で「参加」を押すと、ラウンドの参加の理由で名前を求め、「設定して参加」で1回参加する", async () => {
    // Given
    const view = await show({ userName: null });
    await press(joinButton());
    expect(screen.getByRole("dialog")).toHaveTextContent(t("nameSetupForJoin"));
    expect(view.membership.join).not.toHaveBeenCalled();
    await userEvent.type(
      screen.getByRole("textbox", {
        name: translatorFor("profile")("userName"),
      }),
      "鈴木",
    );

    // When
    await press(screen.getByRole("button", { name: "設定して参加" }));

    // Then
    expect(view.membership.join).toHaveBeenCalledExactlyOnceWith(CODE);
  });
});
