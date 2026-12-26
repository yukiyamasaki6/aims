import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStorage } from "@/storage";
import { createTeamSectionState } from "./team-section-state";

// 保存の名前と版1の値は、直接の値で書く。
const KEY = "aims:teams-section";
const CLOSED = "closed";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const create = () => createTeamSectionState(createStorage());

describe("createTeamSectionState", () => {
  it("生成しただけでは、保存に触れない", () => {
    // Given
    const spies = (["getItem", "setItem", "removeItem"] as const).map(
      (method) => vi.spyOn(Storage.prototype, method),
    );

    // When
    create();

    // Then
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it("保存が無ければ、開いている", () => {
    // Given
    const state = create();

    // When
    const open = state.isOpen();

    // Then
    expect(open).toBe(true);
  });

  it("保存がclosedなら、閉じている", () => {
    // Given
    localStorage.setItem(KEY, CLOSED);
    const state = create();

    // When
    const open = state.isOpen();

    // Then
    expect(open).toBe(false);
  });

  it.each([
    ["空", ""],
    ["open", "open"],
    ["JSON", '{"closed":true}'],
  ])("保存が読めない値(%s)なら、開いていて、値は消える", (_name, value) => {
    // Given
    localStorage.setItem(KEY, value);
    const state = create();

    // When
    const open = state.isOpen();

    // Then
    expect(open).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("開いた状態から切り替えると、閉じてclosedを保存し、購読者へ1回知らせ、作り直しても閉じている", () => {
    // Given
    const state = create();
    const listener = vi.fn();
    state.subscribe(listener);

    // When
    state.toggle();

    // Then
    expect(state.isOpen()).toBe(false);
    expect(localStorage.getItem(KEY)).toBe(CLOSED);
    expect(listener).toHaveBeenCalledOnce();
    expect(create().isOpen()).toBe(false);
  });

  it("閉じた状態から切り替えると、開いて保存を消し、作り直しても開いている", () => {
    // Given
    localStorage.setItem(KEY, CLOSED);
    const state = create();

    // When
    state.toggle();

    // Then
    expect(state.isOpen()).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(create().isOpen()).toBe(true);
  });
});
