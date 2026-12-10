import { describe, expect, it, vi } from "vitest";
import { createFakePageNavigation } from "@/lib/page-navigation/fake-page-navigation-test-helpers";
import {
  createUpdateActivation,
  type SwHost,
  type SwRegistration,
} from "./update-activation";

const PATH = "/rounds/new";

// 境界(Service Workerの提供元、画面の遷移、保存の待ち)を、テストが動かせる偽に替える。
// controlled: 登録の時点で、文書をService Workerが制御しているか。
function setup(options: { controlled?: boolean } = {}) {
  const registration = {
    update: vi.fn<() => Promise<unknown>>(async () => undefined),
  } satisfies SwRegistration;
  const controllerListeners: Array<() => void> = [];
  const host = {
    register: vi.fn<() => Promise<SwRegistration>>(async () => registration),
    controlled: () => options.controlled ?? true,
    onControllerChange: (listener: () => void) => {
      controllerListeners.push(listener);
    },
  } satisfies SwHost;
  const { pageNavigation, go, replace, load, loadReplacing, reload } =
    createFakePageNavigation();
  const persisted = Promise.withResolvers<void>();
  const persistence = {
    whenPersisted: vi.fn<() => Promise<void>>(() => persisted.promise),
  };
  const activation = createUpdateActivation({
    host,
    persistence,
    navigation: pageNavigation,
  });
  return {
    activation,
    registration,
    host,
    persistence,
    persisted,
    go,
    replace,
    load,
    loadReplacing,
    reload,
    emitControllerChange: () => {
      for (const listener of controllerListeners) listener();
    },
  };
}

// 登録の結果を受け取った状態で始める。
async function started(options: { controlled?: boolean } = {}) {
  const env = setup(options);
  env.activation.start();
  await vi.waitFor(() => expect(env.host.register).toHaveBeenCalled());
  await Promise.resolve();
  return env;
}

// 未処理の拒否は実イベントループの次のターンで通知されるため、実タイマーで1ターン待ってから数える。
async function unhandledRejectionsDuring(run: () => Promise<void>) {
  const reasons: unknown[] = [];
  const listener = (reason: unknown) => reasons.push(reason);
  process.on("unhandledRejection", listener);
  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    process.off("unhandledRejection", listener);
  }
  return reasons;
}

describe("createUpdateActivation", () => {
  describe("follow", () => {
    it("読み込みの後に制御するService Workerが替わっていなければ、更新を確かめ、ページを読み込み直さずに移り、保存の完了を待たない", async () => {
      // Given
      const env = await started();

      // When
      env.activation.follow(PATH, false);

      // Then
      expect(env.registration.update).toHaveBeenCalledOnce();
      expect(env.go).toHaveBeenCalledExactlyOnceWith(PATH);
      expect(env.load).not.toHaveBeenCalled();
      expect(env.persistence.whenPersisted).not.toHaveBeenCalled();
    });

    it("読み込みの後に制御するService Workerが替わっていれば、保存の完了を待ってから、移り先のページ全体を読み込む", async () => {
      // Given
      const env = await started();
      env.emitControllerChange();

      // When
      env.activation.follow(PATH, false);
      await Promise.resolve();
      const loadedBeforePersisted = env.load.mock.calls.length;
      env.persisted.resolve();
      await vi.waitFor(() => expect(env.load).toHaveBeenCalled());

      // Then
      expect(loadedBeforePersisted).toBe(0);
      expect(env.load).toHaveBeenCalledExactlyOnceWith(PATH);
      expect(env.go).not.toHaveBeenCalled();
    });

    it("履歴を置き換える移動は、替わっていなければ、ページを読み込み直さずに今の履歴を置き換えて移る", async () => {
      // Given
      const env = await started();

      // When
      env.activation.follow(PATH, true);

      // Then
      expect(env.registration.update).toHaveBeenCalledOnce();
      expect(env.replace).toHaveBeenCalledExactlyOnceWith(PATH);
      expect(env.go).not.toHaveBeenCalled();
    });

    it("履歴を置き換える移動は、替わっていれば、保存の完了を待ってから、今の履歴を置き換えて移り先のページ全体を読み込む", async () => {
      // Given
      const env = await started();
      env.emitControllerChange();

      // When
      env.activation.follow(PATH, true);
      env.persisted.resolve();
      await vi.waitFor(() => expect(env.loadReplacing).toHaveBeenCalled());

      // Then
      expect(env.loadReplacing).toHaveBeenCalledExactlyOnceWith(PATH);
      expect(env.load).not.toHaveBeenCalled();
    });

    it("読み込みの時点で制御されていなかった文書は、最初の制御の開始では替わったとせず、次の替わりから読み込む", async () => {
      // Given
      const env = await started({ controlled: false });
      env.emitControllerChange();

      // When
      env.activation.follow(PATH, false);
      env.emitControllerChange();
      env.activation.follow(PATH, false);
      env.persisted.resolve();
      await vi.waitFor(() => expect(env.load).toHaveBeenCalled());

      // Then
      expect(env.go).toHaveBeenCalledExactlyOnceWith(PATH);
      expect(env.load).toHaveBeenCalledExactlyOnceWith(PATH);
    });

    it("登録の結果を受け取る前は、更新を確かめずに、ページを読み込み直さずに移る", () => {
      // Given
      const env = setup();
      env.host.register.mockReturnValue(new Promise(() => {}));
      env.activation.start();

      // When
      env.activation.follow(PATH, false);

      // Then
      expect(env.registration.update).not.toHaveBeenCalled();
      expect(env.go).toHaveBeenCalledExactlyOnceWith(PATH);
    });

    it("登録の結果を受け取る前に制御するService Workerが替わっても、次のリンクの移動で移り先のページ全体を読み込む", async () => {
      // Given
      const env = setup();
      const registering = Promise.withResolvers<SwRegistration>();
      env.host.register.mockReturnValue(registering.promise);
      env.activation.start();
      env.emitControllerChange();
      registering.resolve(env.registration);
      await Promise.resolve();
      env.persisted.resolve();

      // When
      env.activation.follow(PATH, false);
      await vi.waitFor(() => expect(env.load).toHaveBeenCalled());

      // Then
      expect(env.load).toHaveBeenCalledExactlyOnceWith(PATH);
      expect(env.go).not.toHaveBeenCalled();
    });

    it("更新の確認が拒否されても、未処理の拒否を出さずに移る", async () => {
      // Given
      const env = await started();
      env.registration.update.mockRejectedValue(new Error("offline"));

      // When
      const reasons = await unhandledRejectionsDuring(async () => {
        env.activation.follow(PATH, false);
      });

      // Then
      expect(reasons).toEqual([]);
      expect(env.go).toHaveBeenCalledExactlyOnceWith(PATH);
    });
  });

  describe("reloadToLatest", () => {
    it("制御するService Workerが替わっていれば、保存の完了を待ってから、今のページを読み込み直す", async () => {
      // Given
      const env = await started();
      env.emitControllerChange();

      // When
      env.activation.reloadToLatest();
      await Promise.resolve();
      const reloadedBeforePersisted = env.reload.mock.calls.length;
      env.persisted.resolve();
      await vi.waitFor(() => expect(env.reload).toHaveBeenCalled());

      // Then
      expect(reloadedBeforePersisted).toBe(0);
      expect(env.reload).toHaveBeenCalledOnce();
      expect(env.registration.update).not.toHaveBeenCalled();
    });

    it("替わっていなければ、更新を確かめ、次に替わったときに、保存の完了を待ってから読み込み直す", async () => {
      // Given
      const env = await started();
      env.persisted.resolve();

      // When
      env.activation.reloadToLatest();
      await Promise.resolve();
      const reloadedBeforeChange = env.reload.mock.calls.length;
      env.emitControllerChange();
      await vi.waitFor(() => expect(env.reload).toHaveBeenCalled());

      // Then
      expect(env.registration.update).toHaveBeenCalledOnce();
      expect(reloadedBeforeChange).toBe(0);
      expect(env.reload).toHaveBeenCalledOnce();
    });

    it("読み込みの時点で制御されていなかった文書は、頼まれた後の最初の制御の開始で読み込み直す", async () => {
      // Given
      const env = await started({ controlled: false });
      env.persisted.resolve();

      // When
      env.activation.reloadToLatest();
      env.emitControllerChange();
      await vi.waitFor(() => expect(env.reload).toHaveBeenCalled());

      // Then
      expect(env.reload).toHaveBeenCalledOnce();
    });
  });

  describe("start", () => {
    it("登録が拒否されても、未処理の拒否を出さず、リンクの移動ではページを読み込み直さずに移る", async () => {
      // Given
      const env = setup();
      env.host.register.mockRejectedValue(new Error("unsupported"));

      // When
      const reasons = await unhandledRejectionsDuring(async () => {
        env.activation.start();
      });
      env.activation.follow(PATH, false);

      // Then
      expect(reasons).toEqual([]);
      expect(env.go).toHaveBeenCalledExactlyOnceWith(PATH);
    });
  });
});
