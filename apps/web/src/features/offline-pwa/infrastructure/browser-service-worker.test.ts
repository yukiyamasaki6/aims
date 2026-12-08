import { afterEach, describe, expect, it, vi } from "vitest";
import { SW_PATH } from "@/routes";
import { createBrowserServiceWorker } from "./browser-service-worker";

afterEach(() => {
  vi.unstubAllGlobals();
});

function fakeContainer(registration: unknown) {
  const listeners: Array<() => void> = [];
  return {
    listeners,
    container: {
      register: vi.fn(() => Promise.resolve(registration)),
      addEventListener: (_: string, listener: () => void) =>
        listeners.push(listener),
      removeEventListener: (_: string, listener: () => void) => {
        listeners.splice(listeners.indexOf(listener), 1);
      },
    },
  };
}

describe("createBrowserServiceWorker", () => {
  it("Service Workerのスクリプトを登録し、登録のwaitingを同期で読み、待機中の版へSKIP_WAITINGを送り、更新を確認する", async () => {
    // Given
    const postMessage = vi.fn();
    const raw = {
      waiting: null as { postMessage: typeof postMessage } | null,
      update: vi.fn(() => Promise.resolve()),
    };
    const fake = fakeContainer(raw);
    vi.stubGlobal("navigator", { serviceWorker: fake.container });
    const registration = await createBrowserServiceWorker(SW_PATH).register();

    // When
    const withoutWaiting = registration.waiting;
    registration.skipWaiting();
    raw.waiting = { postMessage };
    const withWaiting = registration.waiting;
    registration.skipWaiting();
    await registration.update();

    // Then
    expect(fake.container.register).toHaveBeenCalledExactlyOnceWith(SW_PATH);
    expect(withoutWaiting).toBe(false);
    expect(withWaiting).toBe(true);
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({
      type: "SKIP_WAITING",
    });
    expect(raw.update).toHaveBeenCalledTimes(1);
  });

  it("controllerchangeを購読し、返した関数で解除する", () => {
    // Given
    const fake = fakeContainer(undefined);
    vi.stubGlobal("navigator", { serviceWorker: fake.container });
    const listener = vi.fn();

    // When
    const stop =
      createBrowserServiceWorker(SW_PATH).onControllerChange(listener);
    const subscribed = fake.listeners.length;
    for (const registered of fake.listeners) registered();
    stop();

    // Then
    expect(subscribed).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(fake.listeners).toHaveLength(0);
  });
});
