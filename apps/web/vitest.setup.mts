import "@testing-library/jest-dom/vitest";

// jsdomはResizeObserverを持たない。大きさの変化を知らせない実装で補う。知らせる必要のあるテストは、各自で差し替える。
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
