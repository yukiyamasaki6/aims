import { describe, expect, it, vi } from "vitest";
import type { SessionReading } from "@/action";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import type { AuthFailure, CallResult, SignInChange } from "./auth-operations";
import { createFakeAuthenticator } from "./fake-authenticator-test-helpers";
import { createSession, SIGN_OUT_TIMEOUT_MS } from "./session";

type SessionStatus = SessionReading["status"];

const accepted: CallResult = { kind: "accepted" };

// 失敗の値(なければnull)を、認証サービスの頼みごとの結果へ写す。
function resultOf(failure: AuthFailure | null): CallResult {
  if (failure === null) return accepted;
  return { kind: "failed", failure };
}

function readingOf(status: SessionStatus): SessionReading {
  return status === "authenticated" ? { status, userId: "user-1" } : { status };
}

// 偽の部品。認証サービス、ページ遷移、時計、通信の境界だけを差し替える。
// サインインの状態の読み取りは、checkがあればその結果を、無ければstate.statusを返す。
// サインアウト(signOutHere)と保存先の削除(discardHere)は、渡した関数の失敗を返す(既定は受け付けられた。状態は変えない)。
function setup(
  options: {
    signOutHere?: () => Promise<AuthFailure | null>;
    discardHere?: () => Promise<AuthFailure | null>;
    offline?: boolean;
    check?: () => Promise<SessionStatus>;
    here?: string;
  } = {},
) {
  const fake = createFakeAuthenticator();
  const { authenticator: authority, state } = fake;
  const check = options.check ?? (async () => state.status);
  const signOutHere = options.signOutHere ?? (async () => null);
  const discardHere = options.discardHere ?? (async () => null);
  authority.signOutHere.mockImplementation(async () =>
    resultOf(await signOutHere()),
  );
  authority.discardHere.mockImplementation(async () =>
    resultOf(await discardHere()),
  );
  authority.readSession.mockImplementation(async () =>
    readingOf(await check()),
  );
  const connectivity = createFakeConnectivity(options.offline ?? false);
  const page = createFakePageNavigation({
    here: options.here ?? "/rounds/new",
  });
  const identity = { write: vi.fn() };
  const clock = createManualClock();
  // 記録の利用者は"user-1"(文書の間、変わらない)。
  const session = createSession({
    clock,
    authenticator: authority,
    pageNavigation: page.pageNavigation,
    recordUser: () => "user-1",
    identity,
    connectivity,
  });
  return {
    session,
    connectivity,
    clock,
    authority,
    page,
    identity,
    state,
    unsubscribe: fake.unsubscribe,
    emit: fake.emit,
  };
}

const signedOut: SignInChange = { kind: "signed-out" };

async function flush() {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

// 利用者がいるサインインの通知。概要の中身は、セッションの見張りに関わらない。
function signedIn(userId: string): SignInChange {
  return {
    kind: "signed-in",
    userId,
    summary: { userId, email: "archer@example.test", google: null },
  };
}

describe("サインアウト", () => {
  it("この端末の失効が受け付けられたら、nullを返し、遷移元の無いサインインへ1回置き換える", async () => {
    // Given
    const { session, authority, page } = setup({ here: "/rounds/new" });

    // When
    const result = await session.signOut();

    // Then
    expect(result).toBeNull();
    expect(authority.signOutHere).toHaveBeenCalledOnce();
    expect(page.loadReplacing).toHaveBeenCalledExactlyOnceWith("/signin");
  });

  it("失効を頼む中で端末のセッションを消した通知が届いても、最後の置き換えは遷移元の無いサインインである", async () => {
    // Given
    const { session, authority, page, emit } = setup({ here: "/rounds/new" });
    session.watch();
    authority.signOutHere.mockImplementation(async () => {
      emit(signedOut);
      return accepted;
    });

    // When
    await session.signOut();

    // Then
    expect(page.loadReplacing).toHaveBeenLastCalledWith("/signin");
  });

  it("失効が受け付けられなければ、その理由を返し、遷移しない", async () => {
    // Given
    const { session, page } = setup({
      signOutHere: async () => ({ kind: "rate_limited" }),
    });

    // When
    const result = await session.signOut();

    // Then
    expect(result).toEqual({ kind: "rate_limited" });
    expect(page.loadReplacing).not.toHaveBeenCalled();
  });

  it("オフラインなら、認証サービスを呼ばず、offlineの失敗を返し、遷移しない", async () => {
    // Given
    const { session, authority, page } = setup({ offline: true });

    // When
    const result = await session.signOut();

    // Then
    expect(result).toEqual({ kind: "offline" });
    expect(authority.signOutHere).not.toHaveBeenCalled();
    expect(page.loadReplacing).not.toHaveBeenCalled();
  });

  describe("上限(SIGN_OUT_TIMEOUT_MS)", () => {
    it("上限までに終わらなければ、通信エラーの失敗を返し、遷移しない", async () => {
      // Given
      const { session, clock, page } = setup({
        signOutHere: () => new Promise<AuthFailure | null>(() => {}),
      });
      const result = session.signOut();

      // When
      await clock.advanceAsync(SIGN_OUT_TIMEOUT_MS);

      // Then
      expect(await result).toEqual({ kind: "unreachable" });
      expect(page.loadReplacing).not.toHaveBeenCalled();
    });

    it("上限の1ms前に受け付けられれば、遷移元の無いサインインへ移る", async () => {
      // Given
      const release = Promise.withResolvers<AuthFailure | null>();
      const { session, clock, page } = setup({
        signOutHere: () => release.promise,
      });
      const result = session.signOut();

      // When
      await clock.advanceAsync(SIGN_OUT_TIMEOUT_MS - 1);
      release.resolve(null);

      // Then
      expect(await result).toBeNull();
      expect(page.loadReplacing).toHaveBeenCalledExactlyOnceWith("/signin");
    });
  });
});

describe("サインインへ移るとき", () => {
  it.each([
    [
      "サインアウトが受け付けられた",
      async ({ session }: ReturnType<typeof setup>) => {
        await session.signOut();
      },
    ],
    [
      "アカウント削除を終えた(端末のセッションを削除できなかった)",
      async ({ session, authority }: ReturnType<typeof setup>) => {
        authority.discardHere.mockResolvedValue({
          kind: "failed",
          failure: { kind: "unreachable" },
        });
        await session.endDeleted();
      },
    ],
    [
      "見張りを始めた時の確認が未認証だった",
      async ({ session, state }: ReturnType<typeof setup>) => {
        state.status = "unauthenticated";
        session.watch();
        await flush();
      },
    ],
  ])("%sときは、端末の識別情報を消してから移る", async (_name, act) => {
    // Given
    const h = setup();

    // When
    await act(h);

    // Then
    expect(h.identity.write).toHaveBeenCalledExactlyOnceWith(null);
    expect(h.page.loadReplacing).toHaveBeenCalledOnce();
    expect(h.identity.write.mock.invocationCallOrder[0]).toBeLessThan(
      h.page.loadReplacing.mock.invocationCallOrder[0] ?? 0,
    );
  });
});

describe("アカウント削除の完了", () => {
  it("端末のセッションを削除し(サインアウトの失効は頼まず)、削除の通知が届いても、最後は遷移元の無いサインインへ置き換える", async () => {
    // Given
    const { session, authority, page, emit } = setup({
      here: "/rounds#settings/account/delete-account",
    });
    session.watch();
    authority.discardHere.mockImplementation(async () => {
      emit(signedOut);
      return accepted;
    });

    // When
    await session.endDeleted();

    // Then
    expect(authority.discardHere).toHaveBeenCalledOnce();
    expect(authority.signOutHere).not.toHaveBeenCalled();
    expect(page.loadReplacing).toHaveBeenLastCalledWith("/signin");
  });

  it("端末のセッションを削除できなくても、遷移元の無いサインインへ移る", async () => {
    // Given
    const { session, page } = setup({
      discardHere: async () => ({ kind: "unreachable" }),
    });

    // When
    await session.endDeleted();

    // Then
    expect(page.loadReplacing).toHaveBeenCalledExactlyOnceWith("/signin");
  });

  it("削除が終わらなければ、10秒の上限で打ち切って、遷移元の無いサインインへ移る", async () => {
    // Given
    const { session, clock, page } = setup({
      discardHere: () => new Promise<AuthFailure | null>(() => {}),
    });
    const ended = session.endDeleted();

    // When
    await clock.advanceAsync(SIGN_OUT_TIMEOUT_MS - 1);
    const before = page.loadReplacing.mock.calls.length;
    await clock.advanceAsync(1);
    await ended;

    // Then
    expect(before).toBe(0);
    expect(page.loadReplacing).toHaveBeenCalledExactlyOnceWith("/signin");
  });
});

describe("セッション喪失の見張り", () => {
  describe("認証状態の変化", () => {
    it("signed-outを受けると、サインインへ移る", () => {
      // Given
      const { session, page, emit } = setup({ here: "/rounds/new" });
      session.watch();

      // When
      emit(signedOut);

      // Then
      expect(page.loadReplacing).toHaveBeenCalledExactlyOnceWith(
        "/signin?returnTo=%2Frounds%2Fnew",
      );
    });
  });

  describe("記録の利用者と違う利用者のサインイン", () => {
    it("記録の利用者と同じ利用者のsigned-inでは、識別情報に触れず、読み込み直さない", () => {
      // Given
      const { session, page, identity, emit } = setup();
      session.watch();

      // When
      emit(signedIn("user-1"));

      // Then
      expect(page.reload).not.toHaveBeenCalled();
      expect(identity.write).not.toHaveBeenCalled();
    });

    it("別の利用者のsigned-inでは、識別情報を新しい利用者へ書いてから、今の文書を1回読み込み直す", () => {
      // Given
      const { session, page, identity, emit } = setup({
        here: "/rounds/r1?a=1#settings/account",
      });
      session.watch();

      // When
      emit(signedIn("user-2"));

      // Then
      expect(identity.write).toHaveBeenCalledExactlyOnceWith("user-2");
      expect(page.reload).toHaveBeenCalledOnce();
      expect(page.loadReplacing).not.toHaveBeenCalled();
      expect(identity.write.mock.invocationCallOrder[0]).toBeLessThan(
        page.reload.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it("記録の利用者と同じ利用者のsigned-inが2回届いた後でも、別の利用者のsigned-inでは、今の文書を1回読み込み直す", () => {
      // Given
      const { session, page, emit } = setup();
      session.watch();
      emit(signedIn("user-1"));
      emit(signedIn("user-1"));

      // When
      emit(signedIn("user-2"));

      // Then
      expect(page.reload).toHaveBeenCalledOnce();
    });

    it.each([
      ["同じ利用者", "user-2"],
      ["さらに別の利用者", "user-3"],
    ])(
      "別の利用者のsigned-inに続けて%sのsigned-inが届いても、読み込み直しの指示は1回である",
      (_name, secondUserId) => {
        // Given
        const { session, page, emit } = setup();
        session.watch();

        // When
        emit(signedIn("user-2"));
        emit(signedIn(secondUserId));

        // Then
        expect(page.reload).toHaveBeenCalledOnce();
      },
    );
  });

  describe("始めた時の確認", () => {
    it("オンラインで未認証なら、サインインへ移る", async () => {
      // Given
      const { session, page } = setup({ check: async () => "unauthenticated" });

      // When
      session.watch();
      await flush();

      // Then
      expect(page.loadReplacing).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["認証済み", "authenticated"],
      ["確かめられない(通信失敗)", "unknown"],
    ] as const)("%sなら、移らない", async (_name, status) => {
      // Given
      const { session, page } = setup({ check: async () => status });

      // When
      session.watch();
      await flush();

      // Then
      expect(page.loadReplacing).not.toHaveBeenCalled();
    });
  });

  describe("やめた後", () => {
    it("認証状態の購読を解除する", () => {
      // Given
      const { session, unsubscribe } = setup();
      const stop = session.watch();

      // When
      stop();

      // Then
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("確認の結果が未認証で返っても、移らない", async () => {
      // Given
      let resolve: (status: SessionStatus) => void = () => {};
      const { session, page } = setup({
        check: () => new Promise<SessionStatus>((r) => (resolve = r)),
      });
      const stop = session.watch();
      stop();

      // When
      resolve("unauthenticated");
      await flush();

      // Then
      expect(page.loadReplacing).not.toHaveBeenCalled();
    });
  });
});
