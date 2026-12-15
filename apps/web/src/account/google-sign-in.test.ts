import { describe, expect, it } from "vitest";
import type { AuthFailure, CallResult } from "@/session";
import { createAccountHarness } from "./account-test-helpers";
import {
  type GoogleSignInEvent,
  type GoogleSignInFlow,
  googleSignInReducer,
  initialGoogleSignInFlow,
} from "./google-sign-in-flow";
import { screenHarness } from "./screen-view-test-helpers";

const RETURN_TO = "%2Frounds%2Fhistory%23settings%2Faccount";
const RETURN_PATH = `/signin?returnTo=${RETURN_TO}`;
const running: GoogleSignInFlow = { running: true, error: null };

const failed = (failure: AuthFailure): CallResult => ({
  kind: "failed",
  failure,
});

function setup({ search = "", offline = false } = {}) {
  const h = createAccountHarness({ offline });
  return {
    googleSignIn: h.account.googleSignIn,
    search,
    authenticator: h.authenticator,
    replace: h.page.replace,
    loadReplacing: h.page.loadReplacing,
    ...screenHarness<GoogleSignInFlow, GoogleSignInEvent>(googleSignInReducer),
  };
}

describe("Googleでのサインインの手続き", () => {
  describe("開始", () => {
    it("オンラインなら、遷移元を載せた戻り先でGoogleの認証を始め、実行中にする", async () => {
      // Given
      const { googleSignIn, authenticator, viewOf } = setup();
      const view = viewOf(initialGoogleSignInFlow);

      // When
      await googleSignIn.start({ returnPath: RETURN_PATH }, view);

      // Then
      expect(authenticator.startGoogleSignIn).toHaveBeenCalledExactlyOnceWith({
        returnPath: RETURN_PATH,
      });
      expect(view.observedState).toEqual({ running: true, error: null });
    });

    it("オフラインなら、理由を示して始めない", async () => {
      // Given
      const { googleSignIn, authenticator, viewOf } = setup({
        offline: true,
      });
      const view = viewOf(initialGoogleSignInFlow);

      // When
      await googleSignIn.start({ returnPath: RETURN_PATH }, view);

      // Then
      expect(authenticator.startGoogleSignIn).not.toHaveBeenCalled();
      expect(view.observedState).toEqual({ running: false, error: "offline" });
    });

    it("以前の失敗を示していても、開始すると失敗を消して実行中にする", async () => {
      // Given
      const { googleSignIn, viewOf } = setup();
      const view = viewOf({ running: false, error: "google_auth_failed" });

      // When
      await googleSignIn.start({ returnPath: RETURN_PATH }, view);

      // Then
      expect(view.observedState).toEqual({ running: true, error: null });
    });

    it("実行中の再押下は、認証を呼ばず、何も変えない", async () => {
      // Given
      const { googleSignIn, authenticator, events, viewOf } = setup();
      const view = viewOf(running);

      // When
      await googleSignIn.start({ returnPath: RETURN_PATH }, view);

      // Then
      expect(authenticator.startGoogleSignIn).not.toHaveBeenCalled();
      expect(events).toEqual([]);
      expect(view.observedState).toEqual(running);
    });

    it("実行中かつオフラインの再押下は、オフラインを示さず、何も変えない", async () => {
      // Given
      const { googleSignIn, authenticator, events, viewOf } = setup({
        offline: true,
      });
      const view = viewOf(running);

      // When
      await googleSignIn.start({ returnPath: RETURN_PATH }, view);

      // Then
      expect(authenticator.startGoogleSignIn).not.toHaveBeenCalled();
      expect(events).toEqual([]);
      expect(view.observedState).toEqual(running);
    });

    it("開始が失敗したら、種類によらずGoogleでの認証の失敗を示して実行中を解く", async () => {
      // Given
      const { googleSignIn, authenticator, viewOf } = setup();
      authenticator.startGoogleSignIn.mockResolvedValue(
        failed({ kind: "other" }),
      );
      const view = viewOf(initialGoogleSignInFlow);

      // When
      await googleSignIn.start({ returnPath: RETURN_PATH }, view);

      // Then
      expect(view.observedState).toEqual({
        running: false,
        error: "google_auth_failed",
      });
    });
  });

  describe("戻りの読み取り", () => {
    it("戻りの無い読み込みでは、URLの書き換えも交換もせず、表示を変えない", async () => {
      // Given
      const {
        googleSignIn,
        search,
        authenticator,
        replace,
        loadReplacing,
        events,
        viewOf,
      } = setup({ search: `?returnTo=${RETURN_TO}` });
      const view = viewOf(initialGoogleSignInFlow);

      // When
      await googleSignIn.resume({ destination: null, search }, view);

      // Then
      expect(replace).not.toHaveBeenCalled();
      expect(authenticator.exchangeGoogleCode).not.toHaveBeenCalled();
      expect(loadReplacing).not.toHaveBeenCalled();
      expect(events).toEqual([]);
      expect(view.observedState).toEqual(initialGoogleSignInFlow);
    });

    it("取り消しの戻りは、遷移元を残してURLから戻りを外すだけで、何も示さず再操作できる", async () => {
      // Given
      const { googleSignIn, search, authenticator, replace, viewOf } = setup({
        search: `?returnTo=${RETURN_TO}&error=access_denied&error_description=denied`,
      });
      const view = viewOf(initialGoogleSignInFlow);

      // When
      await googleSignIn.resume({ destination: null, search }, view);

      // Then
      expect(replace).toHaveBeenCalledExactlyOnceWith(
        `/signin?returnTo=${RETURN_TO}`,
      );
      expect(authenticator.exchangeGoogleCode).not.toHaveBeenCalled();
      expect(view.observedState).toEqual(initialGoogleSignInFlow);
    });

    it("その他の失敗の戻りは、URLから戻りを外し、Googleでの認証の失敗を示して、交換しない", async () => {
      // Given
      const { googleSignIn, search, authenticator, replace, viewOf } = setup({
        search: "?error=server_error&error_description=x",
      });
      const view = viewOf(initialGoogleSignInFlow);

      // When
      await googleSignIn.resume({ destination: null, search }, view);

      // Then
      expect(replace).toHaveBeenCalledExactlyOnceWith("/signin");
      expect(authenticator.exchangeGoogleCode).not.toHaveBeenCalled();
      expect(view.observedState).toEqual({
        running: false,
        error: "google_auth_failed",
      });
    });
  });

  describe("codeの戻り", () => {
    it("先に戻りを外し、交換して成功なら遷移元(ハッシュ付き)へページ全体を置き換え、実行中を解かない", async () => {
      // Given
      const {
        googleSignIn,
        search,
        authenticator,
        replace,
        loadReplacing,
        viewOf,
      } = setup({ search: "?code=x" });
      const order: string[] = [];
      replace.mockImplementation(() => {
        order.push("rewrite");
      });
      authenticator.exchangeGoogleCode.mockImplementation(async () => {
        order.push("exchange");
        return { kind: "accepted" };
      });
      const view = viewOf(initialGoogleSignInFlow);

      // When
      await googleSignIn.resume(
        { destination: "/rounds/history#settings/account", search },
        view,
      );

      // Then
      expect(order).toEqual(["rewrite", "exchange"]);
      expect(authenticator.exchangeGoogleCode).toHaveBeenCalledExactlyOnceWith(
        "x",
      );
      expect(loadReplacing).toHaveBeenCalledExactlyOnceWith(
        "/rounds/history#settings/account",
      );
      expect(view.observedState.running).toBe(true);
    });

    it("招待が遷移元なら、戻りの`code`を外しても招待を残し、交換の後に招待へ置き換える", async () => {
      // Given
      const returnTo = encodeURIComponent("/rounds/join?invite=0123456789AB");
      const {
        googleSignIn,
        search,
        authenticator,
        replace,
        loadReplacing,
        viewOf,
      } = setup({ search: `?returnTo=${returnTo}&code=x` });
      authenticator.exchangeGoogleCode.mockResolvedValue({ kind: "accepted" });
      const view = viewOf(initialGoogleSignInFlow);

      // When
      await googleSignIn.resume(
        { destination: "/rounds/join?invite=0123456789AB", search },
        view,
      );

      // Then
      expect(replace).toHaveBeenCalledExactlyOnceWith(
        `/signin?returnTo=${returnTo}`,
      );
      expect(authenticator.exchangeGoogleCode).toHaveBeenCalledExactlyOnceWith(
        "x",
      );
      expect(loadReplacing).toHaveBeenCalledExactlyOnceWith(
        "/rounds/join?invite=0123456789AB",
      );
    });

    it("遷移元が経路の規則で拒否される値(外部のURL)なら、ホームへ置き換える", async () => {
      // Given
      const { googleSignIn, search, loadReplacing, viewOf } = setup({
        search: "?code=x",
      });

      // When
      await googleSignIn.resume(
        { destination: "https://example.com/", search },
        viewOf(initialGoogleSignInFlow),
      );

      // Then
      expect(loadReplacing).toHaveBeenCalledExactlyOnceWith("/rounds");
    });

    it("交換が失敗したら、失敗の種類によらずGoogleでの認証の失敗を示し、実行中を解いて、置き換えない", async () => {
      // Given
      const { googleSignIn, search, authenticator, loadReplacing, viewOf } =
        setup({
          search: "?code=x",
        });
      authenticator.exchangeGoogleCode.mockResolvedValue(
        failed({ kind: "rate_limited" }),
      );
      const view = viewOf(initialGoogleSignInFlow);

      // When
      await googleSignIn.resume({ destination: null, search }, view);

      // Then
      expect(loadReplacing).not.toHaveBeenCalled();
      expect(view.observedState).toEqual({
        running: false,
        error: "google_auth_failed",
      });
    });
  });
});
