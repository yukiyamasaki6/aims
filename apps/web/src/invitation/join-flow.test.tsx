import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { type FetchResult, whenOnlineOf } from "@/action";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ProfileProvider } from "@/profile";
import {
  createProfileRig,
  PROFILE_FAILED,
} from "@/profile/profile-test-helpers";
import { createFakeConnectivity } from "@/signals/signals-test-helpers";
import { createFakeBrowserInvitation } from "./browser-invitation-test-helpers";
import { InvitationProvider } from "./invitation-context";
import { inviteCodeOf } from "./invite-code";
import type { InviteMatch } from "./invite-types";
import { JoinFlow } from "./join-flow";

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const t = translatorFor("invitation");
const profileText = translatorFor("profile");
const sharedText = translatorFor("shared");

type Target = { name: string };
type Looked = FetchResult<InviteMatch<Target>>;
type Joined = FetchResult<InviteMatch<string>>;

const ok = <T,>(data: T) => ({ status: "ok", data, userId: "user-1" }) as const;
const FOUND = ok({ matched: true, value: { name: "朝練" } } as const);
const JOINED = ok({ matched: true, value: "target-1" } as const);
const UNMATCHED = ok({ matched: false } as const);

const settle = () => act(async () => {});

// 解決の時機をテストが決める約束。
function deferred<T>() {
  return Promise.withResolvers<T>();
}

// 参加の画面を描く。最初の照会は、移動の準備と同じように、描く前に始めて結果を渡す。
function setup(
  options: {
    search?: string;
    userName?: string | null;
    cached?: string | null;
    arrange?: (profile: ReturnType<typeof createProfileRig>) => void;
    lookup?: () => Promise<Looked>;
    join?: () => Promise<Joined>;
  } = {},
) {
  nav.search = options.search ?? "invite=0123456789AB";
  const lookup = vi.fn<(code: string) => Promise<Looked>>(
    options.lookup ?? (async () => FOUND),
  );
  const join = vi.fn<(code: string) => Promise<Joined>>(
    options.join ?? (async () => JOINED),
  );
  const connectivity = createFakeConnectivity();
  const browser = createFakeBrowserInvitation();
  const profile = createProfileRig(options.userName, options.cached);
  options.arrange?.(profile);
  const arrivalKeyOf = (code: string) => `join:${code}`;
  const code = inviteCodeOf(new URLSearchParams(nav.search));
  browser.page.prepare({ key: arrivalKeyOf(code), result: lookup(code) });
  const rendered = render(
    <ProfileProvider profile={profile.profile}>
      <InvitationProvider
        invitation={browser.invitation}
        navigation={browser.navigation}
      >
        <JoinFlow
          title="参加の見出し"
          back={<a href="/back">戻る</a>}
          arrivalKeyOf={arrivalKeyOf}
          lookup={lookup}
          join={join}
          whenOnline={whenOnlineOf(connectivity)}
          joinedPathOf={(id) => `/joined/${id}`}
          nameDescription="名前を決めてください"
          rows={[{ label: "名前の項目", value: (target) => target.name }]}
          note="参加しますか"
          exit={<a href="/list">一覧へ</a>}
        />
      </InvitationProvider>
    </ProfileProvider>,
    { wrapper: IntlTestProvider },
  );
  return {
    ...rendered,
    lookup,
    join,
    navigation: browser.navigation,
    connectivity,
    profile,
  };
}

const joinButton = () => screen.getByRole("button", { name: t("join") });
const queryJoin = () => screen.queryByRole("button", { name: t("join") });

function expectUnusable() {
  expect(screen.getByRole("alert")).toHaveTextContent(t("unmatched"));
  expect(screen.getByRole("link", { name: "一覧へ" })).toHaveAttribute(
    "href",
    "/list",
  );
  expect(screen.queryByText("朝練")).toBeNull();
  expect(queryJoin()).toBeNull();
}

describe("JoinFlow", () => {
  describe("招待の照会", () => {
    it("照会が届くまでは見出しと戻る操作だけを出し、届くと項目名・値・確認の文・押せる「参加」を出す", async () => {
      // Given
      const reply = deferred<Looked>();
      const flow = setup({ lookup: () => reply.promise });
      await settle();
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "参加の見出し",
      );
      expect(screen.getByRole("link", { name: "戻る" })).toBeVisible();
      expect(screen.queryByText("名前の項目")).toBeNull();
      expect(screen.queryByText("参加しますか")).toBeNull();
      expect(queryJoin()).toBeNull();
      expect(screen.queryByText(t("unmatched"))).toBeNull();

      // When
      await act(async () => reply.resolve(FOUND));

      // Then
      expect(screen.getByText("名前の項目")).toBeInTheDocument();
      expect(screen.getByText("参加しますか")).toBeInTheDocument();
      expect(screen.getByText("朝練")).toBeInTheDocument();
      expect(joinButton()).toBeEnabled();
      expect(flow.lookup).toHaveBeenCalledExactlyOnceWith("0123456789AB");
      expect(flow.join).not.toHaveBeenCalled();
    });

    it("URLのコードは正規化して、照会と参加に渡す", async () => {
      // Given
      const user = userEvent.setup();
      const flow = setup({ search: "invite=abcd-oil1-2u45" });
      await settle();

      // When
      await user.click(joinButton());
      await settle();

      // Then
      expect(flow.lookup).toHaveBeenCalledExactlyOnceWith("ABCD01112U45");
      expect(flow.join).toHaveBeenCalledExactlyOnceWith("ABCD01112U45");
    });

    it.each([
      ["招待の指定が無い", ""],
      ["一致する招待が無い", "invite=ZZZZZZZZZZZZ"],
    ])(
      "%sときは、照会して不一致なら、招待が使えないことと戻る操作を出し、招待の先と「参加」を出さない",
      async (_name, search) => {
        // Given

        // When
        const flow = setup({ search, lookup: async () => UNMATCHED });
        await settle();

        // Then
        expect(flow.lookup).toHaveBeenCalledTimes(1);
        expectUnusable();
        expect(flow.join).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["offline", "offline"],
      ["error", "fetchFailed"],
    ] as const)(
      "照会が%sなら、招待が使えないとは示さず、確認できないことと再試行を出し、再試行で照会し直して参加はしない",
      async (status, message) => {
        // Given
        const user = userEvent.setup();
        const replies: Looked[] = [{ status }, FOUND];
        const next = setup({ lookup: async () => replies.shift() as Looked });
        // 通信できないままにして、復帰による照会し直しと区別する。
        if (status === "offline") next.connectivity.goOffline();
        await settle();
        expect(screen.getByText(sharedText(message))).toBeInTheDocument();
        expect(screen.queryByText(t("unmatched"))).toBeNull();
        expect(queryJoin()).toBeNull();

        // When
        await user.click(
          screen.getByRole("button", { name: sharedText("fetchRetry") }),
        );
        await settle();

        // Then
        expect(next.lookup).toHaveBeenCalledTimes(2);
        expect(joinButton()).toBeEnabled();
        expect(next.join).not.toHaveBeenCalled();
      },
    );

    it("照会し直す間は、失敗の文を残して再試行を処理中にする", async () => {
      // Given
      const user = userEvent.setup();
      const replies: Promise<Looked>[] = [
        Promise.resolve({ status: "error" }),
        new Promise<never>(() => {}),
      ];
      setup({ lookup: () => replies.shift() as Promise<Looked> });
      await settle();
      const retry = () =>
        screen.getByRole("button", { name: sharedText("fetchRetry") });

      // When
      await user.click(retry());

      // Then
      expect(screen.getByText(sharedText("fetchFailed"))).toBeInTheDocument();
      expect(retry()).toBeDisabled();
    });

    it("通信できずに照会できなかったときは、通信の復帰を待って照会し直す", async () => {
      // Given
      const replies: Looked[] = [{ status: "offline" }, FOUND];
      const flow = setup({ lookup: async () => replies.shift() as Looked });
      flow.connectivity.goOffline();
      await settle();
      expect(flow.lookup).toHaveBeenCalledTimes(1);

      // When
      await act(async () => flow.connectivity.goOnline());

      // Then
      expect(flow.lookup).toHaveBeenCalledTimes(2);
      expect(screen.getByText("朝練")).toBeInTheDocument();
    });
  });

  describe("「参加」", () => {
    it("押すと同じコードで1回参加し、成功すると参加した先のIDを渡す", async () => {
      // Given
      const user = userEvent.setup();
      const flow = setup();
      await settle();

      // When
      await user.click(joinButton());
      await settle();

      // Then
      expect(flow.join).toHaveBeenCalledExactlyOnceWith("0123456789AB");
      expect(flow.navigation.replace).toHaveBeenCalledExactlyOnceWith(
        "/joined/target-1",
      );
    });

    it("応答を待つ間は押せず、続けて押しても参加は1回である", async () => {
      // Given
      const user = userEvent.setup();
      const flow = setup({ join: () => new Promise<never>(() => {}) });
      await settle();

      // When
      await user.dblClick(joinButton());
      await user.click(joinButton());

      // Then
      expect(joinButton()).toBeDisabled();
      expect(flow.join).toHaveBeenCalledTimes(1);
    });

    it("参加に成功したら、移るまで「参加」を押せないままにする", async () => {
      // Given
      const user = userEvent.setup();
      const flow = setup();
      flow.navigation.replace.mockReturnValue(new Promise<never>(() => {}));
      await settle();

      // When
      await user.click(joinButton());
      await settle();

      // Then
      expect(flow.navigation.replace).toHaveBeenCalledTimes(1);
      expect(joinButton()).toBeDisabled();
    });

    it("参加の応答を待つ間に別の操作があれば、成功しても移らず、「参加」をまた押せる", async () => {
      // Given
      const user = userEvent.setup();
      const reply = deferred<Joined>();
      const flow = setup({ join: () => reply.promise });
      await settle();
      await user.click(joinButton());

      // When
      flow.navigation.begin();
      await act(async () => reply.resolve(JOINED));

      // Then
      expect(flow.navigation.replace).not.toHaveBeenCalled();
      expect(joinButton()).toBeEnabled();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("確認の後に招待が使えなくなっていれば、使えない表示にし、参加した扱いにしない", async () => {
      // Given
      const user = userEvent.setup();
      const flow = setup({ join: async () => UNMATCHED });
      await settle();

      // When
      await user.click(joinButton());
      await settle();

      // Then
      expectUnusable();
      expect(flow.navigation.replace).not.toHaveBeenCalled();
    });

    it.each([
      ["offline", "offline"],
      ["error", "joinFailed"],
    ] as const)(
      "参加が%sなら、理由を示して自動では送り直さず、もう一度押すと参加できる",
      async (status, message) => {
        // Given
        const user = userEvent.setup();
        const replies: Joined[] = [{ status }, JOINED];
        const flow = setup({ join: async () => replies.shift() as Joined });
        await settle();
        await user.click(joinButton());
        await settle();
        expect(screen.getByRole("alert")).toHaveTextContent(
          message === "offline" ? sharedText("offline") : t(message),
        );
        expect(flow.join).toHaveBeenCalledTimes(1);
        expect(flow.navigation.replace).not.toHaveBeenCalled();

        // When
        await user.click(joinButton());
        await settle();

        // Then
        expect(flow.join).toHaveBeenCalledTimes(2);
        expect(flow.navigation.replace).toHaveBeenCalledExactlyOnceWith(
          "/joined/target-1",
        );
      },
    );
  });

  describe("ユーザー名", () => {
    const queryNameSetup = () =>
      screen.queryByRole("dialog", { name: profileText("setupTitle") });
    // ダイアログの後ろの「参加」(支援技術から隠れる)。
    const hiddenJoinButton = () =>
      screen.getByRole("button", { name: t("join"), hidden: true });

    async function press(target: HTMLElement) {
      await userEvent.click(target);
      await settle();
    }

    async function decideName() {
      await userEvent.type(
        screen.getByRole("textbox", { name: profileText("userName") }),
        "佐藤",
      );
      await press(screen.getByRole("button", { name: "設定して参加" }));
    }

    // 名前が未設定の利用者が「参加」を押して、名前の設定を開いた状態にする。
    async function pressUnnamed(options: Parameters<typeof setup>[0] = {}) {
      const flow = setup({ userName: null, ...options });
      await settle();
      await press(joinButton());
      return flow;
    }

    it.each([
      ["使える招待は、招待の先と「参加」", FOUND],
      ["使えない招待は、使えない表示", UNMATCHED],
    ])(
      "未設定で開くと、名前を読まず求めずに照会し、%sを出す",
      async (_name, looked) => {
        // Given
        const pendingName: Parameters<typeof setup>[0] = {
          userName: null,
          arrange: (profile) => {
            profile.select.mockReturnValue(new Promise<never>(() => {}));
          },
          lookup: async () => looked,
        };

        // When
        const flow = setup(pendingName);
        await settle();

        // Then
        expect(flow.lookup).toHaveBeenCalledTimes(1);
        expect(flow.profile.select).not.toHaveBeenCalled();
        expect(queryNameSetup()).toBeNull();
        if (looked === FOUND) {
          expect(screen.getByText("朝練")).toBeInTheDocument();
          expect(joinButton()).toBeEnabled();
        } else {
          expectUnusable();
        }
      },
    );

    it("未設定で「参加」を押すと、理由を示して名前の設定を出し、参加せず、「参加」を押せない", async () => {
      // Given
      const unnamed = {};

      // When
      const flow = await pressUnnamed(unnamed);

      // Then
      expect(queryNameSetup()).toHaveTextContent("名前を決めてください");
      expect(hiddenJoinButton()).toBeDisabled();
      expect(flow.join).not.toHaveBeenCalled();
    });

    it("「設定して参加」で、もう一度押さずに1回参加して、参加した先へ移る", async () => {
      // Given
      const flow = await pressUnnamed();

      // When
      await decideName();

      // Then
      expect(flow.join).toHaveBeenCalledExactlyOnceWith("0123456789AB");
      expect(flow.navigation.replace).toHaveBeenCalledExactlyOnceWith(
        "/joined/target-1",
      );
      expect(queryNameSetup()).toBeNull();
    });

    it("名前の設定を閉じると、参加せず、失敗を出さず、もう一度押すと再び求める", async () => {
      // Given
      const flow = await pressUnnamed();
      await userEvent.keyboard("{Escape}");
      await settle();
      expect(queryNameSetup()).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(joinButton()).toBeEnabled();

      // When
      await press(joinButton());

      // Then
      expect(queryNameSetup()).not.toBeNull();
      expect(flow.join).not.toHaveBeenCalled();
    });

    it("名前の保存に失敗したら参加せず、ダイアログの中でやり直すと参加する", async () => {
      // Given
      const flow = await pressUnnamed({
        arrange: (profile) => {
          profile.update.mockResolvedValueOnce(PROFILE_FAILED as never);
        },
      });
      await decideName();
      expect(queryNameSetup()).not.toBeNull();
      expect(flow.join).not.toHaveBeenCalled();

      // When
      await press(screen.getByRole("button", { name: "設定して参加" }));

      // Then
      expect(flow.join).toHaveBeenCalledTimes(1);
    });

    it("名前を決めた後の参加が失敗すると、理由を示し、もう一度押すと名前を求めずに参加する", async () => {
      // Given
      const replies: Joined[] = [{ status: "error" }, JOINED];
      const flow = await pressUnnamed({
        join: async () => replies.shift() as Joined,
      });
      await decideName();
      expect(screen.getByRole("alert")).toHaveTextContent(t("joinFailed"));

      // When
      await press(joinButton());

      // Then
      expect(queryNameSetup()).toBeNull();
      expect(flow.profile.update).toHaveBeenCalledTimes(1);
      expect(flow.join).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["offline", sharedText("offline")],
      ["error", t("joinFailed")],
    ] as const)(
      "名前の読み込みが%sなら、参加せず、「参加」の下に理由を出す",
      async (status, message) => {
        // Given
        const flow = setup({
          userName: null,
          arrange: (profile) => {
            if (status === "offline") {
              profile.select.mockImplementation(profile.offlineReply as never);
            } else {
              profile.select.mockResolvedValue(PROFILE_FAILED as never);
            }
          },
        });
        await settle();

        // When
        await press(joinButton());

        // Then
        expect(screen.getByRole("alert")).toHaveTextContent(message);
        expect(queryNameSetup()).toBeNull();
        expect(flow.join).not.toHaveBeenCalled();
      },
    );

    it("名前の保存中に画面を外すと、後から保存が成功しても参加しない", async () => {
      // Given
      const reply = deferred<never>();
      const flow = await pressUnnamed({
        arrange: (profile) => {
          profile.update.mockReturnValue(reply.promise);
        },
      });
      await decideName();

      // When
      flow.unmount();
      await act(async () =>
        reply.resolve({ data: null, error: null, status: 200 } as never),
      );

      // Then
      expect(flow.join).not.toHaveBeenCalled();
    });

    it("名前を決めた後の参加が不一致なら、使えない招待の表示にする", async () => {
      // Given
      const flow = await pressUnnamed({ join: async () => UNMATCHED });

      // When
      await decideName();

      // Then
      expectUnusable();
      expect(flow.navigation.replace).not.toHaveBeenCalled();
    });
  });
});
