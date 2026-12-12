import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { type FetchResult, whenOnlineOf } from "@/action";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { createFakeConnectivity } from "@/signals/signals-test-helpers";
import type { InviteMatch } from "./invite-match-types";
import { JoinFlow } from "./join-flow";

const t = translatorFor("invitation");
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
    code?: string;
    lookup?: () => Promise<Looked>;
    join?: () => Promise<Joined>;
  } = {},
) {
  const lookup = vi.fn<(code: string) => Promise<Looked>>(
    options.lookup ?? (async () => FOUND),
  );
  const join = vi.fn<(code: string) => Promise<Joined>>(
    options.join ?? (async () => JOINED),
  );
  const onJoined = vi.fn<(id: string) => void>();
  const connectivity = createFakeConnectivity();
  const rendered = render(
    <JoinFlow
      code={options.code ?? "0123456789AB"}
      lookup={lookup}
      join={join}
      whenOnline={whenOnlineOf(connectivity)}
      onJoined={onJoined}
      exit={<a href="/list">一覧へ</a>}
    >
      {(target) => <p>{target.name}</p>}
    </JoinFlow>,
    { wrapper: IntlTestProvider },
  );
  return { ...rendered, lookup, join, onJoined, connectivity };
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
    it("照会の間は読み込み中を出し、成功すると招待の先と「参加」を出して、押すまで参加しない", async () => {
      // Given
      const reply = deferred<Looked>();
      const flow = setup({ lookup: () => reply.promise });
      expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
      expect(queryJoin()).toBeNull();

      // When
      await act(async () => reply.resolve(FOUND));

      // Then
      expect(screen.getByText("朝練")).toBeInTheDocument();
      expect(joinButton()).toBeEnabled();
      expect(flow.lookup).toHaveBeenCalledExactlyOnceWith("0123456789AB");
      expect(flow.join).not.toHaveBeenCalled();
    });

    it.each([
      ["コードが空(招待の指定なし、ハイフンだけ)", ""],
      ["一致する招待が無い", "ZZZZZZZZZZZZ"],
    ])(
      "%sときは、開いた時点で招待が使えないことと戻る操作を出し、招待の先と「参加」を出さない",
      async (_name, code) => {
        // Given

        // When
        const flow = setup({ code, lookup: async () => UNMATCHED });
        await settle();

        // Then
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
      expect(flow.onJoined).toHaveBeenCalledExactlyOnceWith("target-1");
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
      expect(flow.onJoined).not.toHaveBeenCalled();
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
        expect(flow.onJoined).not.toHaveBeenCalled();

        // When
        await user.click(joinButton());
        await settle();

        // Then
        expect(flow.join).toHaveBeenCalledTimes(2);
        expect(flow.onJoined).toHaveBeenCalledExactlyOnceWith("target-1");
      },
    );
  });
});
