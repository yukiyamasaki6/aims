import { describe, expect, it } from "vitest";
import type {
  AuthFailureKind,
  CallResult,
  EmailChangeConfirmResult,
  EmailChangeRequestResult,
} from "@/session";
import { FAKE_CURRENT_EMAIL } from "@/session/fake-authenticator-test-helpers";
import { createAccountHarness } from "./account-test-helpers";
import {
  type ChangeEmailEvent,
  type ChangeEmailFlow,
  changeEmailReducer,
  initialChangeEmailFlow,
} from "./change-email-flow";
import { screenHarness } from "./screen-view-test-helpers";

const newEmail = "New.Address@example.com";
const failed = (
  kind: AuthFailureKind,
): { kind: "failed"; failure: { kind: AuthFailureKind } } => ({
  kind: "failed",
  failure: { kind },
});

function setup(
  results: {
    request?: EmailChangeRequestResult;
    confirm?: EmailChangeConfirmResult;
    resend?: CallResult;
  } = {},
  offline = false,
) {
  const h = createAccountHarness({ offline });
  const { authenticator } = h;
  if (results.request)
    authenticator.requestEmailChange.mockResolvedValue(results.request);
  if (results.confirm)
    authenticator.confirmEmailChange.mockResolvedValue(results.confirm);
  if (results.resend)
    authenticator.resendEmailChangeCode.mockResolvedValue(results.resend);
  return {
    changeEmail: h.account.changeEmail,
    authenticator,
    connectivity: h.connectivity,
    clock: h.clock,
    ...screenHarness<ChangeEmailFlow, ChangeEmailEvent>(changeEmailReducer),
  };
}

// 要求を受け付けた後の画面。再送できるよう、待ちを明けてチェックのトークンを持たせる。
function resendable(flow: ChangeEmailFlow): ChangeEmailFlow {
  return {
    ...flow,
    resendCooldown: 0,
    captchaToken: "token",
  };
}

describe("メールアドレス変更の手続き", () => {
  describe("request", () => {
    it("新しいメールアドレスで要求を1回頼み、受け付けならコード確認の段階へ進み、再送の待ちが始まる", async () => {
      // Given
      const { changeEmail, authenticator, viewOf } = setup();
      const view = viewOf(initialChangeEmailFlow);

      // When
      await changeEmail.request({ email: newEmail }, view);

      // Then
      expect(authenticator.requestEmailChange).toHaveBeenCalledExactlyOnceWith({
        newEmail,
      });
      expect(view.observedState).toMatchObject({
        step: "code",
        newEmail,
        currentEmail: FAKE_CURRENT_EMAIL,
        resendCooldown: 60,
        pending: null,
      });
    });

    it("オフラインなら、要求を頼まず、offlineを示す", async () => {
      // Given
      const { changeEmail, authenticator, viewOf } = setup({}, true);
      const view = viewOf(initialChangeEmailFlow);

      // When
      await changeEmail.request({ email: newEmail }, view);

      // Then
      expect(authenticator.requestEmailChange).not.toHaveBeenCalled();
      expect(view.observedState).toMatchObject({
        error: "offline",
        pending: null,
      });
    });

    it("オフラインの読み取りは送信ごとに1回で、購読しない", async () => {
      // Given
      const { changeEmail, connectivity, viewOf } = setup({}, true);

      // When
      await changeEmail.request(
        { email: newEmail },
        viewOf(initialChangeEmailFlow),
      );

      // Then
      expect(connectivity.subscribers()).toEqual({ online: 0 });
    });

    it("要求が失敗したときは、その種類が状態に出て、入力の段階のままになる", async () => {
      // Given
      const { changeEmail, viewOf } = setup({
        request: failed("email_exists"),
      });
      const view = viewOf(initialChangeEmailFlow);

      // When
      await changeEmail.request({ email: newEmail }, view);

      // Then
      expect(view.observedState).toMatchObject({
        step: "email",
        error: "email_exists",
        pending: null,
      });
    });
  });

  describe("confirm", () => {
    const otherEmail = "another-current@example.com";
    const codes = { currentCode: "111111", newCode: "222222" };

    async function requested(results: Parameters<typeof setup>[0] = {}) {
      const harness = setup({
        request: { kind: "accepted", currentEmail: otherEmail },
        ...results,
      });
      const view = harness.viewOf(initialChangeEmailFlow);
      await harness.changeEmail.request({ email: newEmail }, view);
      return { ...harness, view };
    }

    it("2欄とも呼ぶときは、変更前、変更後の順に、その欄のメールアドレスと入力のコードで1回ずつ確認を頼み、完了なら完了にする(大文字を含むアドレスも入力のまま渡す)", async () => {
      // Given
      const { changeEmail, authenticator, view } = await requested();
      authenticator.confirmEmailChange
        .mockResolvedValueOnce({ kind: "partial" })
        .mockResolvedValueOnce({ kind: "completed" });

      // When
      await changeEmail.confirm({ codes }, view);

      // Then
      expect(authenticator.confirmEmailChange.mock.calls).toEqual([
        [{ email: otherEmail, code: "111111" }],
        [{ email: newEmail, code: "222222" }],
      ]);
      expect(view.observedState).toMatchObject({
        completed: true,
        error: null,
        fieldErrors: {},
      });
    });

    it("確認の実行中は、実行中の操作が確認であることを示す", async () => {
      // Given
      const { changeEmail, authenticator, view } = await requested();
      const response = Promise.withResolvers<EmailChangeConfirmResult>();
      authenticator.confirmEmailChange.mockReturnValue(response.promise);
      // When
      const running = changeEmail.confirm({ codes }, view);
      const during = view.observedState.pending;
      response.resolve({ kind: "partial" });
      await running;
      // Then
      expect(during).toBe("confirm");
    });

    it("確認済みの欄は呼ばず、もう一方だけを1回頼む", async () => {
      // Given
      const { changeEmail, authenticator, view } = await requested();
      authenticator.confirmEmailChange
        .mockResolvedValueOnce(failed("code_expired"))
        .mockResolvedValueOnce({ kind: "partial" });
      await changeEmail.confirm({ codes }, view);
      authenticator.confirmEmailChange.mockClear();
      authenticator.confirmEmailChange.mockResolvedValueOnce({
        kind: "completed",
      });

      // When
      await changeEmail.confirm(
        { codes: { currentCode: "333333", newCode: "222222" } },
        view,
      );

      // Then
      expect(authenticator.confirmEmailChange).toHaveBeenCalledExactlyOnceWith({
        email: otherEmail,
        code: "333333",
      });
      expect(view.observedState.completed).toBe(true);
    });

    it("両方が一方だけの確認なら、2欄とも確認済みになり、完了にしない", async () => {
      // Given
      const { changeEmail, view } = await requested({
        confirm: { kind: "partial" },
      });

      // When
      await changeEmail.confirm({ codes }, view);

      // Then
      expect(view.observedState).toMatchObject({
        confirmed: { currentCode: true, newCode: true },
        completed: false,
        step: "code",
        error: null,
        fieldErrors: {},
      });
    });

    it("要求の応答の現在のメールアドレスを確認に使う", async () => {
      // Given
      const { changeEmail, authenticator, viewOf } = setup({
        request: { kind: "accepted", currentEmail: otherEmail },
      });
      const view = viewOf(initialChangeEmailFlow);
      await changeEmail.request({ email: newEmail }, view);

      // When
      await changeEmail.confirm({ codes }, view);

      // Then
      expect(authenticator.confirmEmailChange).toHaveBeenCalledWith({
        email: otherEmail,
        code: "111111",
      });
    });

    it("誤りの欄と、制限の失敗が重なったときは、誤りは欄に、制限は全体に出る", async () => {
      // Given
      const { changeEmail, authenticator, view } = await requested();
      authenticator.confirmEmailChange
        .mockResolvedValueOnce(failed("code_expired"))
        .mockResolvedValueOnce(failed("rate_limited"));

      // When
      await changeEmail.confirm({ codes }, view);

      // Then
      expect(view.observedState).toMatchObject({
        fieldErrors: { currentCode: "expiredOrInvalid" },
        error: "rate_limited",
      });
    });

    it("変更前と変更後がコードに紐づかない種類で失敗したときは、最初の失敗(変更前の種類)が全体に出て、欄エラーは無く、確認済みの欄は増えない", async () => {
      // Given
      const { changeEmail, authenticator, view } = await requested();
      authenticator.confirmEmailChange
        .mockResolvedValueOnce(failed("rate_limited"))
        .mockResolvedValueOnce(failed("unreachable"));

      // When
      await changeEmail.confirm({ codes }, view);

      // Then
      expect(view.observedState).toMatchObject({
        error: "rate_limited",
        fieldErrors: {},
        confirmed: { currentCode: false, newCode: false },
        pending: null,
      });
    });

    it("変更前が失敗しても、もう一方を呼び、確認できた欄だけが確認済みになる", async () => {
      // Given
      const { changeEmail, authenticator, view } = await requested();
      authenticator.confirmEmailChange
        .mockResolvedValueOnce(failed("code_expired"))
        .mockResolvedValueOnce({ kind: "partial" });

      // When
      await changeEmail.confirm({ codes }, view);

      // Then
      expect(authenticator.confirmEmailChange).toHaveBeenCalledTimes(2);
      expect(view.observedState.confirmed).toEqual({
        currentCode: false,
        newCode: true,
      });
    });

    it.each([
      ["変更後が確認済みで、変更前を直して送る", true],
      [
        "前の確認の応答が失われ、サーバーで既にもう一方が確認済みのときに再確認する",
        false,
      ],
    ] as const)(
      "%s場面で変更前の確認が完了になったときは、変更後は呼ばず、完了にする",
      async (_name, withConfirmed) => {
        // Given
        const { changeEmail, authenticator, view } = await requested();
        if (withConfirmed) {
          authenticator.confirmEmailChange
            .mockResolvedValueOnce(failed("code_expired"))
            .mockResolvedValueOnce({ kind: "partial" });
          await changeEmail.confirm({ codes }, view);
          authenticator.confirmEmailChange.mockClear();
        }
        authenticator.confirmEmailChange.mockResolvedValueOnce({
          kind: "completed",
        });

        // When
        await changeEmail.confirm(
          { codes: { currentCode: "333333", newCode: "444444" } },
          view,
        );

        // Then
        expect(authenticator.confirmEmailChange).toHaveBeenCalledOnce();
        expect(view.observedState.completed).toBe(true);
      },
    );

    it("2つの確認の結果は、1回だけ反映する", async () => {
      // Given
      const { changeEmail, authenticator, events, view } = await requested();
      authenticator.confirmEmailChange
        .mockResolvedValueOnce({ kind: "partial" })
        .mockResolvedValueOnce(failed("code_expired"));
      events.length = 0;

      // When
      await changeEmail.confirm({ codes }, view);

      // Then
      expect(events.map((event) => event.type)).toEqual(["confirmed"]);
    });
  });

  describe("resend", () => {
    const otherEmail = "another-current@example.com";

    async function requested(options: Parameters<typeof setup>[0] = {}) {
      const harness = setup({
        request: { kind: "accepted", currentEmail: otherEmail },
        ...options,
      });
      const view = harness.viewOf(initialChangeEmailFlow);
      await harness.changeEmail.request({ email: newEmail }, view);
      return { ...harness, view };
    }

    it("再送には、新しいメールアドレスでなく、要求の応答の現在のメールアドレスとチェックのトークンを渡す", async () => {
      // Given
      const { changeEmail, authenticator, viewOf } = setup({
        request: { kind: "accepted", currentEmail: otherEmail },
      });
      const view = viewOf(initialChangeEmailFlow);
      await changeEmail.request({ email: newEmail }, view);
      const ready = viewOf(resendable(view.observedState));

      // When
      await changeEmail.resend(ready);

      // Then
      expect(
        authenticator.resendEmailChangeCode,
      ).toHaveBeenCalledExactlyOnceWith({
        email: otherEmail,
        captchaToken: "token",
      });
    });

    it("再送が受け付けられたときは、確認済みの欄が解け、世代が進み、待ちが60秒で再び始まり、チェックのやり直しを頼む", async () => {
      // Given
      const { changeEmail, resetCheck, viewOf, view } = await requested();
      await changeEmail.confirm(
        { codes: { currentCode: "111111", newCode: "222222" } },
        view,
      );
      const ready = viewOf(resendable(view.observedState));
      const generation = ready.observedState.generation;

      // When
      await changeEmail.resend(ready);

      // Then
      expect(ready.observedState).toMatchObject({
        confirmed: { currentCode: false, newCode: false },
        resendCooldown: 60,
        captchaToken: null,
      });
      expect(ready.observedState.generation).toBeGreaterThan(generation);
      expect(resetCheck).toHaveBeenCalledOnce();
    });

    it.each([
      ["チェックが未完了", { captchaToken: null }, false],
      ["オフライン", {}, true],
    ] as const)("%sなら、再送を頼まない", async (_name, overrides, offline) => {
      // Given
      const { changeEmail, authenticator, connectivity, viewOf, view } =
        await requested();
      if (offline) connectivity.goOffline();
      const blocked = viewOf({
        ...resendable(view.observedState),
        ...overrides,
      });

      // When
      await changeEmail.resend(blocked);

      // Then
      expect(authenticator.resendEmailChangeCode).not.toHaveBeenCalled();
    });

    it("再送が失敗したときは、その種類が出て、チェックのやり直しを頼む", async () => {
      // Given
      const { changeEmail, authenticator, resetCheck, viewOf, view } =
        await requested();
      authenticator.resendEmailChangeCode.mockResolvedValueOnce(
        failed("rate_limited"),
      );
      const ready = viewOf(resendable(view.observedState));

      // When
      await changeEmail.resend(ready);

      // Then
      expect(ready.observedState).toMatchObject({
        error: "rate_limited",
        captchaToken: null,
      });
      expect(resetCheck).toHaveBeenCalledOnce();
    });

    it("オフラインで拒否された再送は、チェックのやり直しを頼まない", async () => {
      // Given
      const { changeEmail, connectivity, resetCheck, viewOf, view } =
        await requested();
      connectivity.goOffline();
      const ready = viewOf(resendable(view.observedState));

      // When
      await changeEmail.resend(ready);

      // Then
      expect(ready.observedState.captchaToken).toBe("token");
      expect(resetCheck).not.toHaveBeenCalled();
    });
  });

  describe("tickCooldown", () => {
    it("1秒後(999msでは送らない)にcooldownTickedを1回送る", () => {
      // Given
      const { changeEmail, clock, events, viewOf } = setup();
      const view = viewOf(initialChangeEmailFlow);

      // When
      changeEmail.tickCooldown(view.dispatch);
      clock.advance(999);
      const before = events.length;
      clock.advance(1);

      // Then
      expect(before).toBe(0);
      expect(events).toEqual([{ type: "cooldownTicked" }]);
    });

    it("返した関数で取り消すと、cooldownTickedを送らない", () => {
      // Given
      const { changeEmail, clock, events, viewOf } = setup();
      const view = viewOf(initialChangeEmailFlow);

      // When
      const cancel = changeEmail.tickCooldown(view.dispatch);
      cancel();
      clock.advance(1000);

      // Then
      expect(events).toEqual([]);
    });
  });

  describe("実行中と離脱", () => {
    const pendingFlow: ChangeEmailFlow = {
      ...initialChangeEmailFlow,
      step: "code",
      currentEmail: FAKE_CURRENT_EMAIL,
      newEmail,
      captchaToken: "token",
      pending: "request",
    };

    const operations = [
      [
        "request",
        (changeEmail: ReturnType<typeof setup>["changeEmail"], view: never) =>
          changeEmail.request({ email: newEmail }, view),
        initialChangeEmailFlow,
        "requestEmailChange",
        { kind: "accepted", currentEmail: "x" },
        1,
      ],
      [
        "confirm",
        (changeEmail: ReturnType<typeof setup>["changeEmail"], view: never) =>
          changeEmail.confirm(
            { codes: { currentCode: "111111", newCode: "222222" } },
            view,
          ),
        { ...pendingFlow, pending: null },
        "confirmEmailChange",
        { kind: "partial" },
        2,
      ],
      [
        "resend",
        (changeEmail: ReturnType<typeof setup>["changeEmail"], view: never) =>
          changeEmail.resend(view),
        { ...pendingFlow, pending: null, resendCooldown: 0 },
        "resendEmailChangeCode",
        { kind: "accepted" },
        1,
      ],
    ] as const;

    it.each(operations)(
      "%sを同じタスクで続けて2回呼んでも、2回目は拒否され、認証の呼び出しは増えない",
      async (_name, run, flow, call, resolved, calls) => {
        // Given
        const { changeEmail, authenticator, viewOf } = setup();
        const view = viewOf(flow);
        const response = Promise.withResolvers<never>();
        authenticator[call].mockReturnValue(response.promise);

        // When
        const first = run(changeEmail, view as never);
        const second = run(changeEmail, view as never);
        response.resolve(resolved as never);
        await Promise.all([first, second]);

        // Then
        expect(authenticator[call]).toHaveBeenCalledTimes(calls);
      },
    );
  });

  describe("開始の判定", () => {
    const codes = { currentCode: "111111", newCode: "222222" };
    async function requested(offline = false) {
      const harness = setup(
        { request: { kind: "accepted", currentEmail: FAKE_CURRENT_EMAIL } },
        offline,
      );
      const view = harness.viewOf(initialChangeEmailFlow);
      await harness.changeEmail.request({ email: newEmail }, view);
      return { ...harness, view };
    }

    it.each([
      ["未入力", "", "required"],
      ["形式不正", "not-an-email", "invalidFormat"],
    ] as const)(
      "新しいメールアドレスが%sなら、要求せず、欄のエラーを示す(オフラインでも、offlineでなく欄のエラー)",
      async (_name, email, kind) => {
        // Given
        const { changeEmail, authenticator, viewOf } = setup({}, true);
        const view = viewOf(initialChangeEmailFlow);
        // When
        await changeEmail.request({ email }, view);
        // Then
        expect(authenticator.requestEmailChange).not.toHaveBeenCalled();
        expect(view.observedState).toMatchObject({
          fieldErrors: { email: kind },
          error: null,
          pending: null,
        });
      },
    );

    it("要求を開始すると、前回のエラーと欄のエラーを消す", async () => {
      // Given
      const { changeEmail, viewOf } = setup();
      const view = viewOf({
        ...initialChangeEmailFlow,
        error: "other",
        fieldErrors: { email: "required" },
      });
      // When
      await changeEmail.request({ email: newEmail }, view);
      // Then
      expect(view.observedState).toMatchObject({
        error: null,
        fieldErrors: {},
      });
    });

    it("要求の受け付けでは、世代を進めず、確認できた欄を持たない", async () => {
      // Given
      const { view } = await requested();
      // Then
      expect(view.observedState).toMatchObject({
        confirmed: { currentCode: false, newCode: false },
        generation: initialChangeEmailFlow.generation,
      });
    });

    it.each([
      [
        "両方が未入力",
        { currentCode: "", newCode: "" },
        { currentCode: "required", newCode: "required" },
      ],
      [
        "変更前だけが未入力",
        { currentCode: "", newCode: "222222" },
        { currentCode: "required" },
      ],
      [
        "変更後だけが未入力",
        { currentCode: "111111", newCode: "" },
        { newCode: "required" },
      ],
    ] as const)(
      "コードの%sなら、未入力の欄ごとにエラーを示し、どの欄も確認しない",
      async (_name, input, fieldErrors) => {
        // Given
        const { changeEmail, authenticator, view } = await requested();
        // When
        await changeEmail.confirm({ codes: input }, view);
        // Then
        expect(authenticator.confirmEmailChange).not.toHaveBeenCalled();
        expect(view.observedState.fieldErrors).toEqual(fieldErrors);
        expect(view.observedState.pending).toBeNull();
      },
    );

    it("変更前が確認できた後は、その欄が空でも誤りにせず、変更後の未入力だけを示す", async () => {
      // Given
      const { changeEmail, authenticator, view } = await requested();
      authenticator.confirmEmailChange
        .mockResolvedValueOnce({ kind: "partial" })
        .mockResolvedValueOnce(failed("code_expired"));
      await changeEmail.confirm({ codes }, view);
      authenticator.confirmEmailChange.mockClear();
      // When
      await changeEmail.confirm(
        { codes: { currentCode: "", newCode: "" } },
        view,
      );
      // Then
      expect(authenticator.confirmEmailChange).not.toHaveBeenCalled();
      expect(view.observedState.fieldErrors).toEqual({ newCode: "required" });
    });

    it("コードが入力済みでもオフラインなら、確認せず、offlineを示す", async () => {
      // Given
      const { changeEmail, authenticator, connectivity, view } =
        await requested();
      connectivity.goOffline();
      // When
      await changeEmail.confirm({ codes }, view);
      // Then
      expect(authenticator.confirmEmailChange).not.toHaveBeenCalled();
      expect(view.observedState).toMatchObject({
        error: "offline",
        pending: null,
      });
    });

    it("メールアドレスを持たない入力の段階では、確認を始めない", async () => {
      // Given
      const { changeEmail, authenticator, viewOf } = setup();
      const view = viewOf(initialChangeEmailFlow);
      // When
      await changeEmail.confirm({ codes }, view);
      // Then
      expect(authenticator.confirmEmailChange).not.toHaveBeenCalled();
      expect(view.observedState).toEqual(initialChangeEmailFlow);
    });

    it("コードに紐づかない失敗の後に再び確認すると、前回の失敗と欄のエラーを消して確認する", async () => {
      // Given
      const { changeEmail, authenticator, view } = await requested();
      authenticator.confirmEmailChange
        .mockResolvedValueOnce(failed("code_expired"))
        .mockResolvedValueOnce(failed("rate_limited"));
      await changeEmail.confirm({ codes }, view);
      authenticator.confirmEmailChange.mockResolvedValue({ kind: "partial" });
      // When
      await changeEmail.confirm({ codes }, view);
      // Then
      expect(view.observedState).toMatchObject({
        error: null,
        fieldErrors: {},
        confirmed: { currentCode: true, newCode: true },
      });
    });

    it("変更前が失敗しても変更後の確認が完了なら、完了にし、前の失敗は示さない", async () => {
      // Given
      const { changeEmail, authenticator, view } = await requested();
      authenticator.confirmEmailChange
        .mockResolvedValueOnce(failed("rate_limited"))
        .mockResolvedValueOnce({ kind: "completed" });
      // When
      await changeEmail.confirm({ codes }, view);
      // Then
      expect(view.observedState).toMatchObject({
        completed: true,
        pending: null,
        error: null,
        fieldErrors: {},
      });
    });

    it.each(["request", "confirm", "resend"] as const)(
      "%sの実行中は、入力に不備があっても別の操作を受け付けず、状態を変えない",
      async (running) => {
        // Given
        const { changeEmail, authenticator, viewOf } = await requested();
        const pendingFlow: ChangeEmailFlow = {
          ...initialChangeEmailFlow,
          step: "code",
          currentEmail: FAKE_CURRENT_EMAIL,
          newEmail,
          captchaToken: "token",
          pending: running,
          resendCooldown: 30,
        };
        const view = viewOf(pendingFlow);
        authenticator.requestEmailChange.mockClear();
        // When
        await changeEmail.request({ email: "" }, view);
        await changeEmail.confirm(
          { codes: { currentCode: "", newCode: "" } },
          view,
        );
        await changeEmail.resend(view);
        // Then
        expect(view.observedState).toEqual(pendingFlow);
        expect(authenticator.requestEmailChange).not.toHaveBeenCalled();
        expect(authenticator.confirmEmailChange).not.toHaveBeenCalled();
        expect(authenticator.resendEmailChangeCode).not.toHaveBeenCalled();
      },
    );
  });

  describe("再送の開始の判定とチェックの待ち", () => {
    async function resendableView(token: string | null) {
      const harness = setup({
        request: { kind: "accepted", currentEmail: FAKE_CURRENT_EMAIL },
      });
      const first = harness.viewOf(initialChangeEmailFlow);
      await harness.changeEmail.request({ email: newEmail }, first);
      const view = harness.viewOf({
        ...first.observedState,
        resendCooldown: 0,
        captchaToken: token,
      });
      return { ...harness, view };
    }

    it("チェックが未完了の再送は、頼まず、実行中のまま待つ", async () => {
      // Given
      const { changeEmail, authenticator, view } = await resendableView(null);
      // When
      await changeEmail.resend(view);
      // Then
      expect(authenticator.resendEmailChangeCode).not.toHaveBeenCalled();
      expect(view.observedState).toMatchObject({
        pending: "resend",
        awaitingCheck: true,
        error: null,
        fieldErrors: {},
      });
    });

    it("待ちの間にトークンが届いた後の再送は、届いたトークンで頼む", async () => {
      // Given
      const { changeEmail, authenticator, view } = await resendableView(null);
      await changeEmail.resend(view);
      view.dispatch({ type: "captchaChecked", token: "fresh" });
      // When
      await changeEmail.resend(view);
      // Then
      expect(
        authenticator.resendEmailChangeCode,
      ).toHaveBeenCalledExactlyOnceWith({
        email: FAKE_CURRENT_EMAIL,
        captchaToken: "fresh",
      });
      expect(view.observedState.awaitingCheck).toBe(false);
    });

    it("待ちの間にトークンが届いても、別の操作は開始せず、状態を変えない", async () => {
      // Given
      const { changeEmail, authenticator, view } = await resendableView(null);
      await changeEmail.resend(view);
      view.dispatch({ type: "captchaChecked", token: "fresh" });
      const waiting = view.observedState;
      // When
      await changeEmail.confirm(
        { codes: { currentCode: "111111", newCode: "222222" } },
        view,
      );
      // Then
      expect(authenticator.confirmEmailChange).not.toHaveBeenCalled();
      expect(view.observedState).toEqual(waiting);
    });

    it("待ちの間に、トークンが無いまま再び押しても、状態を変えない", async () => {
      // Given
      const { changeEmail, view } = await resendableView(null);
      await changeEmail.resend(view);
      const waiting = view.observedState;
      // When
      await changeEmail.resend(view);
      // Then
      expect(view.observedState).toEqual(waiting);
    });

    it("待ちを解く通知で、待ちをやめ、チェックの誤りを示す。解けた後に押すと、すぐには誤りを示さず再び待つ", async () => {
      // Given
      const { changeEmail, view } = await resendableView(null);
      await changeEmail.resend(view);
      // When
      view.dispatch({ type: "checkWaitReleased" });
      const released = view.observedState;
      await changeEmail.resend(view);
      // Then
      expect(released).toMatchObject({
        pending: null,
        awaitingCheck: false,
        fieldErrors: { captcha: "incomplete" },
      });
      expect(view.observedState).toMatchObject({
        pending: "resend",
        awaitingCheck: true,
        error: null,
      });
      expect(view.observedState.fieldErrors.captcha).toBeUndefined();
    });

    it("待ちの間にトークンが届いた後にオフラインなら、再送を頼まず待ちを解き、offlineを示す", async () => {
      // Given
      const { changeEmail, authenticator, connectivity, view } =
        await resendableView(null);
      await changeEmail.resend(view);
      view.dispatch({ type: "captchaChecked", token: "fresh" });
      connectivity.goOffline();
      // When
      await changeEmail.resend(view);
      // Then
      expect(authenticator.resendEmailChangeCode).not.toHaveBeenCalled();
      expect(view.observedState).toMatchObject({
        error: "offline",
        pending: null,
        awaitingCheck: false,
      });
    });

    it("現在のメールアドレスを持たない入力の段階では、再送を始めない", async () => {
      // Given
      const { changeEmail, authenticator, viewOf } = setup();
      const view = viewOf({
        ...initialChangeEmailFlow,
        resendCooldown: 0,
        captchaToken: "token",
      });
      // When
      await changeEmail.resend(view);
      // Then
      expect(authenticator.resendEmailChangeCode).not.toHaveBeenCalled();
      expect(view.observedState.pending).toBeNull();
    });

    it("再送が失敗しても、確認できた欄と世代は保ち、トークンは使い切る。受け付けられたときだけ世代が進む", async () => {
      // Given
      const { changeEmail, authenticator, view } =
        await resendableView("token");
      authenticator.confirmEmailChange
        .mockResolvedValueOnce({ kind: "partial" })
        .mockResolvedValueOnce(failed("code_expired"));
      await changeEmail.confirm(
        { codes: { currentCode: "111111", newCode: "222222" } },
        view,
      );
      const generation = view.observedState.generation;
      authenticator.resendEmailChangeCode.mockResolvedValueOnce(
        failed("rate_limited"),
      );
      // When
      await changeEmail.resend(view);
      const refused = view.observedState;
      view.dispatch({ type: "captchaChecked", token: "again" });
      await changeEmail.resend(view);
      // Then
      expect(refused).toMatchObject({
        error: "rate_limited",
        confirmed: { currentCode: true, newCode: false },
        captchaToken: null,
        generation,
      });
      expect(view.observedState.generation).toBeGreaterThan(generation);
    });
  });

  describe("再送の待機", () => {
    it("1秒ごとに1ずつ減り、0より小さくならない", async () => {
      // Given
      const { changeEmail, clock, viewOf } = setup();
      const view = viewOf(initialChangeEmailFlow);
      await changeEmail.request({ email: newEmail }, view);
      // When
      const start = view.observedState.resendCooldown;
      for (let second = 0; second < 61; second += 1) {
        changeEmail.tickCooldown(view.dispatch);
        clock.advance(1000);
        if (second === 0) expect(view.observedState.resendCooldown).toBe(59);
      }
      // Then
      expect(start).toBe(60);
      expect(view.observedState.resendCooldown).toBe(0);
    });
  });

  it("オフラインで送信して拒否された後、オンラインで再送信すると、要求は1回だけ頼まれる", async () => {
    // Given
    const { changeEmail, authenticator, connectivity, viewOf } = setup(
      {},
      true,
    );
    const view = viewOf(initialChangeEmailFlow);
    await changeEmail.request({ email: newEmail }, view);

    // When
    connectivity.goOnline();
    await changeEmail.request({ email: newEmail }, view);

    // Then
    expect(authenticator.requestEmailChange).toHaveBeenCalledExactlyOnceWith({
      newEmail,
    });
    expect(view.observedState).toMatchObject({ step: "code", error: null });
  });
});
