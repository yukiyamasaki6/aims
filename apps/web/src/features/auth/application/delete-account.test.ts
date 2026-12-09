import { describe, expect, it, vi } from "vitest";
import {
  type DeleteAccountEvent,
  type DeleteAccountFlow,
  deleteAccountReducer,
  initialDeleteAccountFlow,
} from "../domain/delete-account-flow";
import { createDeleteAccountHarness } from "./delete-account-test-helpers";
import { screenHarness } from "./screen-view-test-helpers";

function setup() {
  const h = createDeleteAccountHarness();
  const screen = screenHarness<DeleteAccountFlow, DeleteAccountEvent>(
    deleteAccountReducer,
  );
  return { ...h, ...screen, view: screen.viewOf(initialDeleteAccountFlow) };
}
// 意思確認の画面でチェックが完了した状態にする。
function ready(h: ReturnType<typeof setup>) {
  h.view.dispatch({ type: "captchaChecked", token: "check" });
}
// コード入力で再送待機の60秒が過ぎ、チェックを取り直した状態にする。
function passResendWait(h: ReturnType<typeof setup>) {
  for (let second = 0; second < 60; second += 1)
    h.view.dispatch({ type: "cooldownTicked" });
  h.view.dispatch({ type: "captchaChecked", token: "resend-check" });
}
async function sendOtp(h: ReturnType<typeof setup>) {
  ready(h);
  await h.deleteAccount.sendCode(h.view);
}

describe("アカウント削除", () => {
  it("「アカウントを削除」の送信は、直近にOTPでログインしていても削除を呼ばず、自動登録せずに現在メールへコードを送ってコード入力へ進む", async () => {
    // Given
    const h = setup();
    ready(h);
    // When
    await h.deleteAccount.sendCode(h.view);
    // Then
    expect(h.authenticator.sendCode).toHaveBeenCalledExactlyOnceWith({
      email: "archer@example.test",
      captchaToken: "check",
      shouldCreateUser: false,
    });
    expect(h.view.observedState).toMatchObject({
      step: "code",
      userId: "user-1",
      email: "archer@example.test",
      pending: null,
      error: null,
    });
    expect(h.account.delete).not.toHaveBeenCalled();
    expect(h.eraser.erase).not.toHaveBeenCalled();
  });
  it("チェックが未完了の押下は、現在の利用者の取得も送付も始めず、意思確認のまま処理中として待つ", async () => {
    // Given
    const h = setup();
    // When
    await h.deleteAccount.sendCode(h.view);
    // Then
    expect(h.authenticator.readCurrentAccount).not.toHaveBeenCalled();
    expect(h.authenticator.sendCode).not.toHaveBeenCalled();
    expect(h.view.observedState).toMatchObject({
      step: "email",
      pending: "send",
      awaitingCheck: true,
    });
  });
  it("コードを確認できたら、送付先の利用者を削除し、端末記録を消して遷移元なしのサインインへ進む", async () => {
    // Given
    const h = setup();
    await sendOtp(h);
    // When
    await h.deleteAccount.verifyCode({ code: "123456" }, h.view);
    // Then
    expect(h.authenticator.verifyCode).toHaveBeenCalledWith(
      expect.objectContaining({ email: "archer@example.test", code: "123456" }),
    );
    expect(h.account.delete).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(h.eraser.erase).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(h.eraseOther).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(h.page.loadReplacing).toHaveBeenCalledExactlyOnceWith("/signin");
    expect(h.view.observedState.pending).toBe("verify");
  });
  it("操作の列を消せなくても、ほかの記録を消し、遷移元なしのサインインへ進む", async () => {
    // Given
    const h = setup();
    await sendOtp(h);
    h.eraser.erase.mockRejectedValue(new Error("storage"));
    // When
    await h.deleteAccount.verifyCode({ code: "123456" }, h.view);
    // Then
    expect(h.eraseOther).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(h.page.loadReplacing).toHaveBeenCalledExactlyOnceWith("/signin");
  });
  it("確認後の削除が失敗（拒否・確定失敗・結果不明の区別なし）で終わると、記録を消さず、意思確認へ戻ってその他の失敗を示し、対象と再送待機を保ってトークンを破棄する", async () => {
    // Given
    const h = setup();
    await sendOtp(h);
    h.view.dispatch({ type: "captchaChecked", token: "resend-check" });
    h.account.delete.mockResolvedValue({ kind: "failed" });
    // When
    await h.deleteAccount.verifyCode({ code: "123456" }, h.view);
    // Then
    expect(h.view.observedState).toMatchObject({
      step: "email",
      error: "other",
      pending: null,
      userId: "user-1",
      email: "archer@example.test",
      resendCooldown: 60,
      captchaToken: null,
    });
    expect(h.eraser.erase).not.toHaveBeenCalled();
    expect(h.page.loadReplacing).not.toHaveBeenCalled();
  });
  it("管理者が自分1人のチームがあるために削除を断られると、記録を消さず、意思確認へ戻ってその種類の失敗を持ち、対象と再送待機を保ってトークンを破棄する", async () => {
    // Given
    const h = setup();
    await sendOtp(h);
    h.view.dispatch({ type: "captchaChecked", token: "resend-check" });
    h.account.delete.mockResolvedValue({ kind: "sole-team-admin" });
    // When
    await h.deleteAccount.verifyCode({ code: "123456" }, h.view);
    // Then
    expect(h.view.observedState).toMatchObject({
      step: "email",
      error: "soleTeamAdmin",
      pending: null,
      userId: "user-1",
      email: "archer@example.test",
      resendCooldown: 60,
      captchaToken: null,
    });
    expect(h.eraser.erase).not.toHaveBeenCalled();
    expect(h.page.loadReplacing).not.toHaveBeenCalled();
  });
  it.each([
    ["code_expired", { fieldErrors: { code: "expiredOrInvalid" } }],
    ["rate_limited", { error: "rate_limited" }],
    ["unreachable", { error: "unreachable" }],
  ] as const)(
    "コード確認の%sでは削除せずコード段階を保つ",
    async (kind, shown) => {
      // Given
      const h = setup();
      await sendOtp(h);
      h.authenticator.verifyCode.mockResolvedValue({
        kind: "failed",
        failure: { kind },
      });
      // When
      await h.deleteAccount.verifyCode({ code: "000000" }, h.view);
      // Then
      expect(h.view.observedState).toMatchObject({
        step: "code",
        pending: null,
        ...shown,
      });
      expect(h.account.delete).not.toHaveBeenCalled();
      expect(h.eraser.erase).not.toHaveBeenCalled();
    },
  );
});

describe("排他と完了", () => {
  it("「アカウントを削除」の二重押下は現在の利用者の取得も送付も重複させない", async () => {
    // Given
    const h = setup();
    ready(h);
    // When
    await Promise.all([
      h.deleteAccount.sendCode(h.view),
      h.deleteAccount.sendCode(h.view),
    ]);
    // Then
    expect(h.authenticator.readCurrentAccount).toHaveBeenCalledOnce();
    expect(h.authenticator.sendCode).toHaveBeenCalledOnce();
    expect(h.account.delete).not.toHaveBeenCalled();
  });
  it("確認して削除の二重押下はコード確認も削除も重複させない", async () => {
    // Given
    const h = setup();
    await sendOtp(h);
    // When
    await Promise.all([
      h.deleteAccount.verifyCode({ code: "123456" }, h.view),
      h.deleteAccount.verifyCode({ code: "123456" }, h.view),
    ]);
    // Then
    expect(h.authenticator.verifyCode).toHaveBeenCalledOnce();
    expect(h.account.delete).toHaveBeenCalledOnce();
  });
  it("削除の後に端末のセッションを消せなくても、記録を消して遷移元なしのサインインへ移る", async () => {
    // Given
    const h = setup();
    await sendOtp(h);
    h.authenticator.discardHere.mockResolvedValue({
      kind: "failed",
      failure: { kind: "unreachable" },
    });
    // When
    await h.deleteAccount.verifyCode({ code: "123456" }, h.view);
    // Then
    expect(h.eraser.erase).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(h.page.loadReplacing).toHaveBeenCalledExactlyOnceWith("/signin");
  });
  it("再送待機の計時は1秒後に残り秒数を進める出来事を送る", () => {
    // Given
    const h = setup();
    const dispatch = vi.fn();
    // When
    h.deleteAccount.tickCooldown(dispatch);
    h.clock.advance(1000);
    // Then
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "cooldownTicked",
    });
  });
});

describe("対象の確認の失敗", () => {
  it("送付前の現在の利用者の取得に失敗したときは送付せず、意思確認に留まって失敗を示す", async () => {
    // Given
    const h = setup();
    ready(h);
    h.authenticator.readCurrentAccount.mockResolvedValue({
      kind: "failed",
      failure: { kind: "unreachable" },
    });
    // When
    await h.deleteAccount.sendCode(h.view);
    // Then
    expect(h.authenticator.sendCode).not.toHaveBeenCalled();
    expect(h.account.delete).not.toHaveBeenCalled();
    expect(h.view.observedState).toMatchObject({
      step: "email",
      error: "unreachable",
      pending: null,
    });
  });
});

describe("コード送付と確認の失敗・オフライン", () => {
  it("送信間隔などでコード送付が拒否されたときは削除を呼ばず、意思確認に留まってその理由を示す", async () => {
    // Given
    const h = setup();
    ready(h);
    h.authenticator.sendCode.mockResolvedValue({
      kind: "failed",
      failure: { kind: "rate_limited" },
    });
    // When
    await h.deleteAccount.sendCode(h.view);
    // Then
    expect(h.view.observedState).toMatchObject({
      step: "email",
      error: "rate_limited",
      pending: null,
    });
    expect(h.account.delete).not.toHaveBeenCalled();
  });
  it("コード入力での再送が拒否されたときは、コード入力に留まってその理由を示す", async () => {
    // Given
    const h = setup();
    await sendOtp(h);
    passResendWait(h);
    h.authenticator.sendCode.mockResolvedValue({
      kind: "failed",
      failure: { kind: "rate_limited" },
    });
    // When
    await h.deleteAccount.sendCode(h.view);
    // Then
    expect(h.view.observedState).toMatchObject({
      step: "code",
      error: "rate_limited",
      pending: null,
    });
    expect(h.account.delete).not.toHaveBeenCalled();
  });
  it("コード入力で再送待機と取り直したチェックの後に再送すると、同じ対象の現在メールへ新しいチェックの結果で送る", async () => {
    // Given
    const h = setup();
    await sendOtp(h);
    passResendWait(h);
    // When
    await h.deleteAccount.sendCode(h.view);
    // Then
    expect(h.authenticator.sendCode).toHaveBeenLastCalledWith({
      email: "archer@example.test",
      captchaToken: "resend-check",
      shouldCreateUser: false,
    });
    expect(h.authenticator.sendCode).toHaveBeenCalledTimes(2);
    expect(h.view.observedState).toMatchObject({ step: "code", error: null });
  });
  it.each(["send", "verify"] as const)(
    "オフラインでは%sの対象確認も要求も行わない",
    async (operation) => {
      // Given
      const h = setup();
      if (operation === "send") ready(h);
      if (operation === "verify") await sendOtp(h);
      h.authenticator.readCurrentAccount.mockClear();
      h.connectivity.goOffline();
      // When
      if (operation === "send") await h.deleteAccount.sendCode(h.view);
      if (operation === "verify")
        await h.deleteAccount.verifyCode({ code: "123456" }, h.view);
      // Then
      expect(h.authenticator.readCurrentAccount).not.toHaveBeenCalled();
      expect(h.authenticator.sendCode).toHaveBeenCalledTimes(
        operation === "verify" ? 1 : 0,
      );
      expect(h.authenticator.verifyCode).not.toHaveBeenCalled();
      expect(h.account.delete).not.toHaveBeenCalled();
    },
  );
});
