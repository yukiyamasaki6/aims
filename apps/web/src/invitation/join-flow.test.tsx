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
import type { InviteMatch } from "./invite-match-types";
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
  const rendered = render(
    <ProfileProvider profile={profile.profile}>
      <InvitationProvider
        invitation={browser.invitation}
        navigation={browser.navigation}
      >
        <JoinFlow
          title="参加の見出し"
          back={<a href="/back">戻る</a>}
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
    it("照会の間も、見出し・項目名・文・押せる「参加」を出して値の場所だけを棒にし、照会が終わると値を出す", async () => {
      // Given
      const reply = deferred<Looked>();
      const flow = setup({ lookup: () => reply.promise });
      await settle();
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "参加の見出し",
      );
      expect(screen.getByText("名前の項目")).toBeInTheDocument();
      expect(screen.getByText("参加しますか")).toBeInTheDocument();
      expect(joinButton()).toBeEnabled();
      expect(screen.queryByText("朝練")).toBeNull();

      // When
      await act(async () => reply.resolve(FOUND));

      // Then
      expect(screen.getByText("朝練")).toBeInTheDocument();
      expect(joinButton()).toBeEnabled();
      expect(flow.lookup).toHaveBeenCalledExactlyOnceWith("0123456789AB");
      expect(flow.join).not.toHaveBeenCalled();
    });

    it("照会の間に「参加」を押すと、参加できる", async () => {
      // Given
      const user = userEvent.setup();
      const reply = deferred<Looked>();
      const flow = setup({ lookup: () => reply.promise });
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
      ["コードが空", "invite="],
      ["ハイフンだけ", "invite=---"],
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
      await settle();

      // When
      await user.click(joinButton());
      await settle();

      // Then
      expect(flow.navigation.replace).toHaveBeenCalledTimes(1);
      expect(joinButton()).toBeDisabled();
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
    it.each([
      ["使える招待", FOUND, true],
      ["使えない招待", UNMATCHED, false],
    ])(
      "名前を決めていなければ、%sでも名前の設定を先に出して招待の結果を出さず、決めた後に結果を出し、自動では参加しない",
      async (_name, looked, usable) => {
        // Given
        const user = userEvent.setup();
        const flow = setup({ userName: null, lookup: async () => looked });
        await settle();
        expect(screen.getByText("名前を決めてください")).toBeInTheDocument();
        expect(queryJoin()).toBeNull();
        expect(screen.queryByText("朝練")).toBeNull();
        expect(screen.queryByText(t("unmatched"))).toBeNull();

        // When
        await user.type(
          screen.getByRole("textbox", { name: profileText("userName") }),
          "佐藤",
        );
        await user.click(
          screen.getByRole("button", { name: profileText("setupSubmit") }),
        );
        await settle();

        // Then
        expect(flow.profile.update).toHaveBeenCalledTimes(1);
        expect(queryJoin() !== null).toBe(usable);
        expect(screen.queryByText(t("unmatched")) === null).toBe(usable);
        expect(flow.join).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["空白だけの名前", "   ", undefined],
      ["保存の失敗", "佐藤", PROFILE_FAILED],
    ])(
      "名前の設定で%sは、名前の設定に留まり、参加の画面へ進まない",
      async (_name, value, failure) => {
        // Given
        const flow = setup({
          userName: null,
          arrange: (profile) => {
            if (failure) profile.update.mockResolvedValue(failure);
          },
        });
        await settle();

        // When
        await userEvent.type(
          screen.getByRole("textbox", { name: profileText("userName") }),
          value,
        );
        await userEvent.click(
          screen.getByRole("button", { name: profileText("setupSubmit") }),
        );
        await settle();

        // Then
        expect(
          screen.getByRole("textbox", { name: profileText("userName") }),
        ).toHaveValue(value);
        expect(queryJoin()).toBeNull();
        expect(flow.join).not.toHaveBeenCalled();
      },
    );

    it("端末に名前が無く読めなければ、失敗と再試行を出し、読めたら本文へ進む", async () => {
      // Given
      const user = userEvent.setup();
      setup({
        arrange: (profile) =>
          profile.select.mockResolvedValueOnce(PROFILE_FAILED as never),
      });
      await settle();
      expect(queryJoin()).toBeNull();

      // When
      await user.click(
        screen.getByRole("button", { name: sharedText("fetchRetry") }),
      );
      await settle();

      // Then
      expect(joinButton()).toBeEnabled();
    });

    it("端末に名前があれば、裏での名前の読み直しに失敗しても「参加」を出す", async () => {
      // Given
      const flow = setup({
        userName: "佐藤",
        cached: "佐藤",
        arrange: (profile) =>
          profile.select.mockResolvedValueOnce(PROFILE_FAILED as never),
      });

      // When
      await settle();

      // Then
      expect(joinButton()).toBeEnabled();
      expect(screen.queryByText(sharedText("fetchFailed"))).toBeNull();
      expect(flow.join).not.toHaveBeenCalled();
    });

    it("端末に名前があれば、名前の読み込みを待たずに「参加」を出す", async () => {
      // Given
      const flow = setup({ userName: "佐藤", cached: "佐藤" });

      // When
      await settle();

      // Then
      expect(joinButton()).toBeEnabled();
      expect(flow.join).not.toHaveBeenCalled();
    });
  });
});
