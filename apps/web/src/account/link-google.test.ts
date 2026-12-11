import { describe, expect, it } from "vitest";
import type {
  AccountSummary,
  AuthFailure,
  AuthFailureKind,
  CallResult,
} from "@/session";
import { createAccountHarness, DB_OK, dbError } from "./account-test-helpers";
import type { GoogleReturn } from "./google-return";
import {
  initialLinkGoogleFlow,
  type LinkGoogleEvent,
  type LinkGoogleFlow,
  linkGoogleReducer,
} from "./link-google-flow";
import { screenHarness } from "./screen-view-test-helpers";

const RETURN_PATH = "/rounds?link-google=1#settings/account";
const CODE_RETURN: GoogleReturn = { kind: "code", code: "x" };

const unlinked: AccountSummary = {
  userId: "user-1",
  email: "archer@example.test",
  google: null,
};
const linked: AccountSummary = {
  ...unlinked,
  google: { id: "identity-google", email: "archer@gmail.example.test" },
};

const failed = (failure: AuthFailure): CallResult => ({
  kind: "failed",
  failure,
});

function setup({
  offline = false,
  stored = unlinked,
  reading = unlinked,
}: {
  offline?: boolean;
  stored?: AccountSummary;
  reading?: AccountSummary | null;
} = {}) {
  const h = createAccountHarness({ offline, stored, reading });
  const harness = screenHarness<LinkGoogleFlow, LinkGoogleEvent>(
    linkGoogleReducer,
  );
  return {
    linkGoogle: h.account.linkGoogle,
    authenticator: h.authenticator,
    rpc: h.rpc,
    summaries: h.summaries,
    ...harness,
    viewOf: () => harness.viewOf(initialLinkGoogleFlow),
  };
}

describe("Googleアカウントの追加・解除の手続き", () => {
  describe("追加の開始", () => {
    it("オンラインなら、「追加」の印つきの戻り先でGoogleの認証を始め、Googleの画面へ移る間も追加中のままにする", async () => {
      // Given
      const { linkGoogle, authenticator, viewOf } = setup();
      const view = viewOf();

      // When
      await linkGoogle.start(view);

      // Then
      expect(authenticator.startGoogleLink).toHaveBeenCalledExactlyOnceWith({
        returnPath: RETURN_PATH,
      });
      expect(view.observedState.pending).toBe("adding");
    });

    it("オフラインなら、理由を示して始めない", async () => {
      // Given
      const { linkGoogle, authenticator, viewOf } = setup({ offline: true });
      const view = viewOf();

      // When
      await linkGoogle.start(view);

      // Then
      expect(authenticator.startGoogleLink).not.toHaveBeenCalled();
      expect(view.observedState).toMatchObject({
        pending: null,
        error: "offline",
      });
    });

    it("開始が失敗したら、種類によらずGoogleでの認証の失敗を示して追加中を解く", async () => {
      // Given
      const { linkGoogle, authenticator, viewOf } = setup();
      authenticator.startGoogleLink.mockResolvedValue(
        failed({ kind: "unreachable" }),
      );
      const view = viewOf();

      // When
      await linkGoogle.start(view);

      // Then
      expect(view.observedState).toMatchObject({
        pending: null,
        error: "google_auth_failed",
      });
    });
  });

  describe("codeの戻り", () => {
    it("交換せず、読み直した内容で記録を更新し、知らせも失敗も出さずに追加中を解く", async () => {
      // Given
      const { linkGoogle, summaries, viewOf } = setup({ reading: linked });
      const view = viewOf();

      // When
      await linkGoogle.load(view, CODE_RETURN);

      // Then
      expect(summaries.read()).toEqual(linked);
      expect(view.observedState).toEqual(initialLinkGoogleFlow);
    });

    it("読み直せないときは、何も示さず、記録を変えない", async () => {
      // Given
      const { linkGoogle, summaries, viewOf } = setup({ reading: null });
      const view = viewOf();

      // When
      await linkGoogle.load(view, CODE_RETURN);

      // Then
      expect(view.observedState).toEqual(initialLinkGoogleFlow);
      expect(summaries.write).not.toHaveBeenCalled();
    });
  });

  describe("失敗の戻り", () => {
    it.each<[string, GoogleReturn, AuthFailureKind | null]>([
      ["取り消し", { kind: "cancelled" }, null],
      ["別のアカウントで使用中", { kind: "taken" }, "google_link_taken"],
      ["その他の失敗", { kind: "failed" }, "google_auth_failed"],
    ])(
      "%sの戻りは、各失敗(取り消しは何も示さない)を示し、読み直さず、記録を変えない",
      async (_name, googleReturn, kind) => {
        // Given
        const { linkGoogle, authenticator, summaries, viewOf } = setup();
        const view = viewOf();

        // When
        await linkGoogle.load(view, googleReturn);

        // Then
        expect(view.observedState).toEqual({
          ...initialLinkGoogleFlow,
          error: kind,
        });
        expect(authenticator.readAccount).not.toHaveBeenCalled();
        expect(summaries.write).not.toHaveBeenCalled();
      },
    );
  });

  describe("戻りの無い読み込み", () => {
    it("オンラインなら、読み直して記録を更新し、画面の状態は変えない", async () => {
      // Given
      const { linkGoogle, summaries, events, viewOf } = setup({
        reading: linked,
      });

      // When
      await linkGoogle.load(viewOf(), null);

      // Then
      expect(summaries.read()).toEqual(linked);
      expect(events).toEqual([]);
    });

    it("オフラインなら、読み直さない", async () => {
      // Given
      const { linkGoogle, authenticator, viewOf } = setup({ offline: true });

      // When
      await linkGoogle.load(viewOf(), null);

      // Then
      expect(authenticator.readAccount).not.toHaveBeenCalled();
    });
  });

  describe("解除", () => {
    it("メールの手段の準備の後に、Googleの手段を解除し、読み直した内容で記録を更新する(知らせは出ない)", async () => {
      // Given
      const { linkGoogle, authenticator, rpc, summaries, viewOf } = setup({
        stored: linked,
        reading: unlinked,
      });
      const order: string[] = [];
      rpc.mockImplementation(async () => {
        order.push("ensure");
        return DB_OK;
      });
      authenticator.unlinkGoogle.mockImplementation(async () => {
        order.push("unlink");
        return true;
      });
      const view = viewOf();

      // When
      await linkGoogle.remove({ identityId: "identity-google" }, view);

      // Then
      expect(order).toEqual(["ensure", "unlink"]);
      expect(rpc).toHaveBeenCalledExactlyOnceWith("ensure_email_identity", {});
      expect(authenticator.unlinkGoogle).toHaveBeenCalledExactlyOnceWith(
        "identity-google",
      );
      expect(authenticator.readAccount).toHaveBeenCalledOnce();
      expect(summaries.read()).toEqual(unlinked);
      expect(view.observedState).toEqual(initialLinkGoogleFlow);
    });

    it("解除の後に読み直せないときは、記録の概要からGoogleを外す", async () => {
      // Given
      const { linkGoogle, summaries, viewOf } = setup({
        stored: linked,
        reading: null,
      });
      const view = viewOf();

      // When
      await linkGoogle.remove({ identityId: "identity-google" }, view);

      // Then
      expect(summaries.read()).toEqual(unlinked);
      expect(view.observedState).toEqual(initialLinkGoogleFlow);
    });

    it.each([
      ["準備が拒否された", "rejected"],
      ["準備の呼び出しが投げた(通信の失敗)", "thrown"],
    ] as const)(
      "%sら、解除せず、記録を変えず、解除の失敗を示す",
      async (_name, failure) => {
        // Given
        const { linkGoogle, authenticator, rpc, summaries, viewOf } = setup({
          stored: linked,
        });
        if (failure === "rejected")
          rpc.mockResolvedValue(dbError("rejected", 403));
        else rpc.mockRejectedValue(new Error("network"));
        const view = viewOf();

        // When
        await linkGoogle.remove({ identityId: "identity-google" }, view);

        // Then
        expect(authenticator.unlinkGoogle).not.toHaveBeenCalled();
        expect(summaries.read()).toEqual(linked);
        expect(view.observedState).toMatchObject({
          pending: null,
          error: "google_unlink_failed",
        });
      },
    );

    it("解除できなかったら、読み直さず、記録を変えず、解除の失敗を示す", async () => {
      // Given
      const { linkGoogle, authenticator, summaries, viewOf } = setup({
        stored: linked,
      });
      authenticator.unlinkGoogle.mockResolvedValue(false);
      const view = viewOf();

      // When
      await linkGoogle.remove({ identityId: "identity-google" }, view);

      // Then
      expect(authenticator.readAccount).not.toHaveBeenCalled();
      expect(summaries.write).not.toHaveBeenCalled();
      expect(view.observedState.error).toBe("google_unlink_failed");
    });

    it("オフラインなら、何も送らず、オフラインの案内を示す", async () => {
      // Given
      const { linkGoogle, authenticator, rpc, viewOf } = setup({
        offline: true,
        stored: linked,
      });
      const view = viewOf();

      // When
      await linkGoogle.remove({ identityId: "identity-google" }, view);

      // Then
      expect(rpc).not.toHaveBeenCalled();
      expect(authenticator.unlinkGoogle).not.toHaveBeenCalled();
      expect(view.observedState.error).toBe("offline");
    });
  });
});
