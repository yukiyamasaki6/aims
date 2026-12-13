import { describe, expect, it } from "vitest";
import type {
  AccountSummary,
  AuthFailure,
  AuthFailureKind,
  CallResult,
} from "@/session";
import { createAccountHarness, DB_OK, dbError } from "./account-test-helpers";
import type { GoogleReturn } from "./google-return";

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
  return {
    linkGoogle: h.account.linkGoogle,
    authenticator: h.authenticator,
    rpc: h.rpc,
    summaries: h.summaries,
  };
}

describe("Googleアカウントの追加・解除の手続き", () => {
  describe("追加の開始", () => {
    it("オンラインなら、「追加」の印つきの戻り先でGoogleの認証を始め、失敗を返さない", async () => {
      // Given
      const { linkGoogle, authenticator } = setup();

      // When
      const failure = await linkGoogle.start();

      // Then
      expect(authenticator.startGoogleLink).toHaveBeenCalledExactlyOnceWith({
        returnPath: RETURN_PATH,
      });
      expect(failure).toBeNull();
    });

    it("オフラインなら、始めずにオフラインを返す", async () => {
      // Given
      const { linkGoogle, authenticator } = setup({ offline: true });

      // When
      const failure = await linkGoogle.start();

      // Then
      expect(authenticator.startGoogleLink).not.toHaveBeenCalled();
      expect(failure).toBe("offline");
    });

    it("開始が失敗したら、種類によらずGoogleでの認証の失敗を返す", async () => {
      // Given
      const { linkGoogle, authenticator } = setup();
      authenticator.startGoogleLink.mockResolvedValue(
        failed({ kind: "unreachable" }),
      );

      // When
      const failure = await linkGoogle.start();

      // Then
      expect(failure).toBe("google_auth_failed");
    });
  });

  describe("codeの戻り", () => {
    it("交換せず、読み直した内容で記録を更新し、失敗を返さない", async () => {
      // Given
      const { linkGoogle, summaries } = setup({ reading: linked });

      // When
      const failure = await linkGoogle.handleReturn(CODE_RETURN);

      // Then
      expect(summaries.read()).toEqual(linked);
      expect(failure).toBeNull();
    });

    it("読み直せないときは、失敗を返さず、記録を変えない", async () => {
      // Given
      const { linkGoogle, summaries } = setup({ reading: null });

      // When
      const failure = await linkGoogle.handleReturn(CODE_RETURN);

      // Then
      expect(failure).toBeNull();
      expect(summaries.write).not.toHaveBeenCalled();
    });
  });

  describe("失敗の戻り", () => {
    it.each<[string, GoogleReturn, AuthFailureKind | null]>([
      ["取り消し", { kind: "cancelled" }, null],
      ["別のアカウントで使用中", { kind: "taken" }, "google_link_taken"],
      ["その他の失敗", { kind: "failed" }, "google_auth_failed"],
    ])(
      "%sの戻りは、各失敗(取り消しは何も示さない)を返し、読み直さず、記録を変えない",
      async (_name, googleReturn, kind) => {
        // Given
        const { linkGoogle, authenticator, summaries } = setup();

        // When
        const failure = await linkGoogle.handleReturn(googleReturn);

        // Then
        expect(failure).toBe(kind);
        expect(authenticator.readAccount).not.toHaveBeenCalled();
        expect(summaries.write).not.toHaveBeenCalled();
      },
    );
  });

  describe("戻りの無い読み込み", () => {
    it("オンラインなら、読み直して記録を更新する", async () => {
      // Given
      const { linkGoogle, summaries } = setup({ reading: linked });

      // When
      await linkGoogle.refresh();

      // Then
      expect(summaries.read()).toEqual(linked);
    });

    it("オフラインなら、読み直さない", async () => {
      // Given
      const { linkGoogle, authenticator } = setup({ offline: true });

      // When
      await linkGoogle.refresh();

      // Then
      expect(authenticator.readAccount).not.toHaveBeenCalled();
    });
  });

  describe("解除", () => {
    it("メールの手段の準備の後に、Googleの手段を解除し、読み直した内容で記録を更新する", async () => {
      // Given
      const { linkGoogle, authenticator, rpc, summaries } = setup({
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

      // When
      const failure = await linkGoogle.remove({
        identityId: "identity-google",
      });

      // Then
      expect(order).toEqual(["ensure", "unlink"]);
      expect(rpc).toHaveBeenCalledExactlyOnceWith("ensure_email_identity", {});
      expect(authenticator.unlinkGoogle).toHaveBeenCalledExactlyOnceWith(
        "identity-google",
      );
      expect(authenticator.readAccount).toHaveBeenCalledOnce();
      expect(summaries.read()).toEqual(unlinked);
      expect(failure).toBeNull();
    });

    it.each([
      ["準備が拒否された", "rejected"],
      ["準備の呼び出しが投げた(通信の失敗)", "thrown"],
    ] as const)(
      "%sら、解除せず、記録を変えず、解除の失敗を返す",
      async (_name, failureOfPreparation) => {
        // Given
        const { linkGoogle, authenticator, rpc, summaries } = setup({
          stored: linked,
        });
        if (failureOfPreparation === "rejected")
          rpc.mockResolvedValue(dbError("rejected", 403));
        else rpc.mockRejectedValue(new Error("network"));

        // When
        const failure = await linkGoogle.remove({
          identityId: "identity-google",
        });

        // Then
        expect(authenticator.unlinkGoogle).not.toHaveBeenCalled();
        expect(summaries.read()).toEqual(linked);
        expect(failure).toBe("google_unlink_failed");
      },
    );

    it("解除できなかったら、読み直さず、記録を変えず、解除の失敗を返す", async () => {
      // Given
      const { linkGoogle, authenticator, summaries } = setup({
        stored: linked,
      });
      authenticator.unlinkGoogle.mockResolvedValue(false);

      // When
      const failure = await linkGoogle.remove({
        identityId: "identity-google",
      });

      // Then
      expect(authenticator.readAccount).not.toHaveBeenCalled();
      expect(summaries.write).not.toHaveBeenCalled();
      expect(failure).toBe("google_unlink_failed");
    });

    it("オフラインなら、何も送らず、オフラインを返す", async () => {
      // Given
      const { linkGoogle, authenticator, rpc } = setup({
        offline: true,
        stored: linked,
      });

      // When
      const failure = await linkGoogle.remove({
        identityId: "identity-google",
      });

      // Then
      expect(rpc).not.toHaveBeenCalled();
      expect(authenticator.unlinkGoogle).not.toHaveBeenCalled();
      expect(failure).toBe("offline");
    });
  });
});
