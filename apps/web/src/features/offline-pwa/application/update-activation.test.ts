import { describe, expect, it, vi } from "vitest";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakePageNavigation } from "@/lib/page-navigation/fake-page-navigation-test-helpers";
import {
  createUpdateActivation,
  type SwHost,
  type SwRegistration,
} from "./update-activation";

const DEADLINE_MS = 1000;
const PATH = "/rounds/new";

type FakeRegistration = SwRegistration & {
  waiting: boolean;
  skipWaiting: ReturnType<typeof vi.fn<() => void>>;
  update: ReturnType<typeof vi.fn<() => Promise<void>>>;
};

// 境界(Service Workerの提供元、画面の遷移、保存の待ち、時計)を、テストが動かせる偽に替える。
function setup() {
  const clock = createManualClock();
  const registration: FakeRegistration = {
    waiting: false,
    skipWaiting: vi.fn<() => void>(),
    update: vi.fn<() => Promise<void>>(async () => {}),
  };
  let registrationReady: (value: SwRegistration) => void = () => {};
  const controllerListeners = new Set<() => void>();
  const host: SwHost = {
    register: vi.fn(async () => registration),
    onControllerChange: (listener) => {
      controllerListeners.add(listener);
      return () => controllerListeners.delete(listener);
    },
  };
  const { pageNavigation, go, load } = createFakePageNavigation();
  const persistence = {
    whenPersisted: vi.fn<() => Promise<void>>(async () => {}),
  };
  const activation = createUpdateActivation({
    host,
    persistence,
    clock,
    navigation: pageNavigation,
    deadlineMs: DEADLINE_MS,
  });
  return {
    activation,
    clock,
    registration,
    host,
    persistence,
    go,
    load,
    controllerListeners,
    emitControllerChange: () => {
      for (const listener of [...controllerListeners]) listener();
    },
    withheldRegistration() {
      host.register = vi.fn(
        () =>
          new Promise<SwRegistration>((resolve) => {
            registrationReady = resolve;
          }),
      );
      return () => registrationReady(registration);
    },
  };
}

// 登録を保持した状態で始める。
async function started() {
  const env = setup();
  env.activation.start();
  await env.clock.advanceAsync(0);
  return env;
}

// 未処理の拒否は実イベントループの次のターンで通知されるため、manual clockとは別に実タイマーで1ターン待ってから数える。
function watchUnhandledRejections() {
  const reasons: unknown[] = [];
  const listener = (reason: unknown) => reasons.push(reason);
  process.on("unhandledRejection", listener);
  return {
    reasons,
    async settle() {
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    stop: () => process.off("unhandledRejection", listener),
  };
}

describe("createUpdateActivation", () => {
  describe("follow", () => {
    it("waitingがあれば、SKIP_WAITINGを1回送り、controllerchangeと保存の再確認の後に、移り先のページを読み込む", async () => {
      // Given
      const env = await started();
      env.registration.waiting = true;

      // When
      env.activation.follow(PATH);
      await env.clock.advanceAsync(0);
      const sentBeforeChange = env.registration.skipWaiting.mock.calls.length;
      const loadedBeforeChange = env.load.mock.calls.length;
      env.emitControllerChange();
      await env.clock.advanceAsync(0);

      // Then
      expect(sentBeforeChange).toBe(1);
      expect(loadedBeforeChange).toBe(0);
      expect(env.persistence.whenPersisted).toHaveBeenCalledTimes(1);
      expect(env.load).toHaveBeenCalledExactlyOnceWith(PATH);
      expect(env.go).not.toHaveBeenCalled();
    });

    it("waitingが無ければ、ページを読み込み直さずに移り、保存の完了も待たない", async () => {
      // Given
      const env = await started();

      // When
      env.activation.follow(PATH);
      await env.clock.advanceAsync(0);

      // Then
      expect(env.go).toHaveBeenCalledExactlyOnceWith(PATH);
      expect(env.load).not.toHaveBeenCalled();
      expect(env.persistence.whenPersisted).not.toHaveBeenCalled();
    });

    it("登録の保持の前の移動は切り替えず、遅れて登録が返っても、合図を送らず保存の完了も待たない", async () => {
      // Given
      const env = setup();
      env.registration.waiting = true;
      const release = env.withheldRegistration();
      env.activation.start();

      // When
      env.activation.follow(PATH);
      release();
      await env.clock.advanceAsync(0);

      // Then
      expect(env.go).toHaveBeenCalledExactlyOnceWith(PATH);
      expect(env.registration.skipWaiting).not.toHaveBeenCalled();
      expect(env.persistence.whenPersisted).not.toHaveBeenCalled();
    });

    it("controllerchangeが1秒来なければ、合図を1回だけ送り、ページを読み込み直さずに移る", async () => {
      // Given
      const env = await started();
      env.registration.waiting = true;

      // When
      env.activation.follow(PATH);
      await env.clock.advanceAsync(DEADLINE_MS);

      // Then
      expect(env.registration.skipWaiting).toHaveBeenCalledTimes(1);
      expect(env.go).toHaveBeenCalledExactlyOnceWith(PATH);
      expect(env.load).not.toHaveBeenCalled();
      expect(env.persistence.whenPersisted).not.toHaveBeenCalled();
      expect(env.controllerListeners.size).toBe(0);
    });

    it("controllerchangeの後、読み込みの直前に保存を再確認し、追記された保存の完了を待つ", async () => {
      // Given
      const env = await started();
      env.registration.waiting = true;
      let finish: () => void = () => {};
      env.persistence.whenPersisted.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      );
      env.activation.follow(PATH);
      await env.clock.advanceAsync(0);

      // When
      env.emitControllerChange();
      await env.clock.advanceAsync(100);
      const beforeFinish = env.load.mock.calls.length;
      finish();
      await env.clock.advanceAsync(0);

      // Then
      expect(beforeFinish).toBe(0);
      expect(env.load).toHaveBeenCalledTimes(1);
    });

    it("再確認が期限を超えたときは読み込まず、ページを読み込み直さずに移る", async () => {
      // Given
      const env = await started();
      env.registration.waiting = true;
      env.persistence.whenPersisted.mockReturnValueOnce(
        new Promise<void>(() => {}),
      );
      env.activation.follow(PATH);
      await env.clock.advanceAsync(0);
      env.emitControllerChange();

      // When
      await env.clock.advanceAsync(DEADLINE_MS);

      // Then
      expect(env.load).not.toHaveBeenCalled();
      expect(env.go).toHaveBeenCalledExactlyOnceWith(PATH);
    });

    it("有効化待ちと保存の再確認は、押下から1つの1秒を共有する", async () => {
      // Given
      const env = await started();
      env.registration.waiting = true;
      let finish: () => void = () => {};
      env.persistence.whenPersisted.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      );
      env.activation.follow(PATH);
      await env.clock.advanceAsync(900);
      env.emitControllerChange();
      await env.clock.advanceAsync(0);

      // When
      await env.clock.advanceAsync(99);
      const beforeDeadline = env.load.mock.calls.length;
      finish();
      await env.clock.advanceAsync(0);

      // Then
      expect(beforeDeadline).toBe(0);
      expect(env.load).toHaveBeenCalledTimes(1);
    });

    it("有効化待ちを900msで済ませても、1秒を過ぎた保存の再確認では切り替えない", async () => {
      // Given
      const env = await started();
      env.registration.waiting = true;
      let finish: () => void = () => {};
      env.persistence.whenPersisted.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      );
      env.activation.follow(PATH);
      await env.clock.advanceAsync(900);
      env.emitControllerChange();
      await env.clock.advanceAsync(0);

      // When
      await env.clock.advanceAsync(100);
      finish();
      await env.clock.advanceAsync(0);

      // Then
      expect(env.load).not.toHaveBeenCalled();
      expect(env.go).toHaveBeenCalledTimes(1);
    });

    it("切り替え中の追加の移動は無視し、二重に始めない", async () => {
      // Given
      const env = await started();
      env.registration.waiting = true;
      env.activation.follow(PATH);
      await env.clock.advanceAsync(0);

      // When
      env.activation.follow("/teams");
      await env.clock.advanceAsync(0);

      // Then
      expect(env.go).not.toHaveBeenCalled();
      expect(env.registration.skipWaiting).toHaveBeenCalledTimes(1);
    });

    it("諦めた移動の次の移動では、再び判定して切り替える", async () => {
      // Given
      const env = await started();
      env.registration.waiting = true;
      env.activation.follow(PATH);
      await env.clock.advanceAsync(DEADLINE_MS);

      // When
      env.activation.follow("/teams");
      await env.clock.advanceAsync(0);
      env.emitControllerChange();
      await env.clock.advanceAsync(0);

      // Then
      expect(env.registration.skipWaiting).toHaveBeenCalledTimes(2);
      expect(env.load).toHaveBeenCalledExactlyOnceWith("/teams");
    });
  });

  describe("start", () => {
    it("登録が拒否されても未処理の拒否を出さず、移動では切り替えない", async () => {
      // Given
      const env = setup();
      env.registration.waiting = true;
      vi.mocked(env.host.register).mockRejectedValue(new Error("failed"));
      const watcher = watchUnhandledRejections();

      try {
        // When
        env.activation.start();
        await env.clock.advanceAsync(0);
        env.activation.follow(PATH);
        await env.clock.advanceAsync(0);
        await watcher.settle();

        // Then
        expect(watcher.reasons).toEqual([]);
        expect(env.go).toHaveBeenCalledExactlyOnceWith(PATH);
        expect(env.registration.skipWaiting).not.toHaveBeenCalled();
        expect(env.persistence.whenPersisted).not.toHaveBeenCalled();
      } finally {
        watcher.stop();
      }
    });
  });

  describe("pathChanged", () => {
    it("waitingが無ければ更新を確認する", async () => {
      // Given
      const env = await started();

      // When
      env.activation.pathChanged();

      // Then
      expect(env.registration.update).toHaveBeenCalledTimes(1);
    });

    it("waitingがあるリンク以外の移動では、合図も保存の待ちもしないが、更新は確認する", async () => {
      // Given
      const env = await started();
      env.registration.waiting = true;

      // When
      env.activation.pathChanged();

      // Then
      expect(env.registration.skipWaiting).not.toHaveBeenCalled();
      expect(env.persistence.whenPersisted).not.toHaveBeenCalled();
      expect(env.registration.update).toHaveBeenCalledTimes(1);
    });

    it("登録が拒否されても、未処理の拒否を出さず、更新の確認もしない", async () => {
      // Given
      const env = setup();
      vi.mocked(env.host.register).mockRejectedValue(new Error("failed"));
      const watcher = watchUnhandledRejections();
      env.activation.start();
      await env.clock.advanceAsync(0);

      try {
        // When
        env.activation.pathChanged();
        await env.clock.advanceAsync(0);
        await watcher.settle();

        // Then
        expect(watcher.reasons).toEqual([]);
        expect(env.registration.update).not.toHaveBeenCalled();
      } finally {
        watcher.stop();
      }
    });

    it("更新の確認が拒否されてもエラーにならない", async () => {
      // Given
      const env = await started();
      env.registration.update.mockRejectedValue(new Error("offline"));

      // When
      env.activation.pathChanged();
      await env.clock.advanceAsync(0);

      // Then
      expect(env.registration.update).toHaveBeenCalledTimes(1);
    });
  });
});
