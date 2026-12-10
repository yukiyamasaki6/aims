import { afterEach, describe, expect, it, vi } from "vitest";
import { SW_PATH } from "@/routes";
import { createBrowserServiceWorker } from "./browser-service-worker";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createBrowserServiceWorker", () => {
  it("Service Workerのスクリプトを登録し、その登録を返す", async () => {
    // Given
    const registration = { update: vi.fn() };
    const register = vi.fn(async () => registration);
    vi.stubGlobal("navigator", { serviceWorker: { register } });

    // When
    const registered = await createBrowserServiceWorker(SW_PATH).register();

    // Then
    expect(register).toHaveBeenCalledExactlyOnceWith(SW_PATH);
    expect(registered).toBe(registration);
  });

  it("Service Workerを使えない環境では、登録が拒否する", async () => {
    // Given
    vi.stubGlobal("navigator", {});

    // When
    const registering = createBrowserServiceWorker(SW_PATH).register();

    // Then
    await expect(registering).rejects.toThrow(TypeError);
  });

  it("制御しているService Workerの有無を返す", () => {
    // Given
    const serviceWorker = { controller: null as object | null };
    vi.stubGlobal("navigator", { serviceWorker });
    const host = createBrowserServiceWorker(SW_PATH);

    // When
    const before = host.controlled();
    serviceWorker.controller = {};
    const after = host.controlled();

    // Then
    expect(before).toBe(false);
    expect(after).toBe(true);
  });

  it("controllerchangeを購読する", () => {
    // Given
    const target = new EventTarget();
    vi.stubGlobal("navigator", { serviceWorker: target });
    const listener = vi.fn();

    // When
    createBrowserServiceWorker(SW_PATH).onControllerChange(listener);
    target.dispatchEvent(new Event("controllerchange"));

    // Then
    expect(listener).toHaveBeenCalledOnce();
  });

  it("Service Workerを使えない環境では、制御されていないとし、購読しても投げない", () => {
    // Given
    vi.stubGlobal("navigator", {});
    const host = createBrowserServiceWorker(SW_PATH);

    // When
    const controlled = host.controlled();
    const subscribe = () => host.onControllerChange(vi.fn());

    // Then
    expect(controlled).toBe(false);
    expect(subscribe).not.toThrow();
  });
});
