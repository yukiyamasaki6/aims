// 開く手順の時系列。記録の持ち主は、取得の結果を届ける時点と、ラウンドの値・通知をテストが決める偽物にする。
import { describe, expect, it, vi } from "vitest";
import type { FetchResult } from "@/action";
import type { RefreshResult, RoundView } from "../ledger";
import { seedTargetFaces } from "../rules/target-face-test-helpers";
import { createRoundOpening, openingViewOf } from "./opening";

const ROUND_ID = "round-1";
const FACES = seedTargetFaces();

function shown(): RoundView {
  return {
    kind: "shown",
    targetFaces: FACES,
    state: {
      roundConfig: {
        name: "ラウンド",
        roundDate: "2026-12-10",
        format: "outdoor",
        bowType: "recurve",
      },
      status: "in_progress",
      distances: [
        {
          id: "d-1",
          position_key: "a",
          distance: 70,
          total_ends: 6,
          arrows_per_end: 6,
          target_face_id: FACES[0].id,
          is_marked: true,
        },
      ],
      shots: [],
      owners: [],
      roundDisabled: false,
      readOnly: false,
      ownerNames: [],
    },
  } as RoundView;
}

type Deferred<T> = { resolve(value: T): void };

// 偽の記録の持ち主。取得は呼ばれた順に待たせ、テストが結果を届ける。
function createFakeRecords(initial: RoundView) {
  let view = initial;
  const listeners = new Set<() => void>();
  const calls: Deferred<RefreshResult>[] = [];
  return {
    records: {
      round: () => view,
      watchRound: vi.fn((_id: string, listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      }),
      refresh: vi.fn(
        () =>
          new Promise<RefreshResult>((resolve) => {
            calls.push({ resolve });
          }),
      ),
    },
    calls,
    listeners,
    // ラウンドの値を変え、そのラウンドの購読者へ知らせる。
    notify(next: RoundView = view) {
      view = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

function createFakeFaces() {
  const calls: Deferred<FetchResult<unknown>>[] = [];
  const fetch = vi.fn(
    () =>
      new Promise<FetchResult<unknown>>((resolve) => {
        calls.push({ resolve });
      }),
  );
  return { fetch, calls };
}

// 通信の復帰の待ち。`online`を呼ぶと、待っている者を1回だけ呼ぶ。
function createFakeOnline() {
  const waiting = new Set<() => void>();
  return {
    whenOnline: vi.fn((listener: () => void) => {
      waiting.add(listener);
      return () => {
        waiting.delete(listener);
      };
    }),
    waiting,
    online() {
      for (const listener of [...waiting]) {
        waiting.delete(listener);
        listener();
      }
    },
  };
}

function setup(initial: RoundView = { kind: "unready", missing: "round" }) {
  const fake = createFakeRecords(initial);
  const faces = createFakeFaces();
  const online = createFakeOnline();
  const opening = createRoundOpening(ROUND_ID, {
    records: fake.records,
    fetchTargetFaces: faces.fetch,
    whenOnline: online.whenOnline,
  });
  const changed = vi.fn();
  opening.watch(changed);
  return { opening, fake, faces, online, changed };
}

async function settle() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

describe("openingViewOf", () => {
  it.each([
    ["loading", { kind: "loading" }, null, null, "loading"],
    ["gone", { kind: "gone" }, "ok", null, "not-found"],
    [
      "unready(round)・結果待ち",
      { kind: "unready", missing: "round" },
      null,
      null,
      "loading",
    ],
    [
      "unready(round)・offline",
      { kind: "unready", missing: "round" },
      "offline",
      null,
      "offline",
    ],
    [
      "unready(round)・error",
      { kind: "unready", missing: "round" },
      "error",
      null,
      "error",
    ],
    [
      "unready(round)・deferred",
      { kind: "unready", missing: "round" },
      "deferred",
      null,
      "loading",
    ],
    [
      "unready(round)・ok(記録にまだ現れていない)",
      { kind: "unready", missing: "round" },
      "ok",
      null,
      "loading",
    ],
    [
      "unready(targetFaces)・的の取得がoffline",
      { kind: "unready", missing: "targetFaces" },
      "ok",
      "offline",
      "offline",
    ],
    [
      "unready(targetFaces)・的の取得がerror",
      { kind: "unready", missing: "targetFaces" },
      "offline",
      "error",
      "error",
    ],
    [
      "unready(targetFaces)・的の取得の結果待ち",
      { kind: "unready", missing: "targetFaces" },
      "offline",
      null,
      "loading",
    ],
  ] as const)(
    "%s は %s を出す",
    (_label, round, roundResult, facesResult, expected) => {
      expect(
        openingViewOf(round as RoundView, roundResult, facesResult).kind,
      ).toBe(expected);
    },
  );

  it("shown は、記録の持ち主の値をそのまま出す", () => {
    const view = shown();
    expect(openingViewOf(view, null, null)).toBe(view);
  });
});

describe("開いたとき", () => {
  it("取得を1度だけ呼び、ラウンドの通知を購読する。結果を待つ間は読み込み中", () => {
    const { opening, fake } = setup();

    opening.start();
    opening.start();

    expect(fake.records.refresh).toHaveBeenCalledTimes(1);
    expect(fake.records.refresh).toHaveBeenCalledWith(ROUND_ID);
    expect(fake.records.watchRound).toHaveBeenCalledTimes(1);
    expect(opening.view().kind).toBe("loading");
  });

  it("端末に表示できる内容があれば、取得の結果を待たずに表示する", () => {
    const { opening } = setup(shown());

    opening.start();

    expect(opening.view().kind).toBe("shown");
  });

  it("取得の成功で記録に現れると表示し、それ以上は呼ばない", async () => {
    const { opening, fake, changed } = setup();
    opening.start();

    fake.calls[0].resolve("ok");
    await settle();
    fake.notify(shown());

    expect(opening.view().kind).toBe("shown");
    expect(fake.records.refresh).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalled();
  });
});

describe("見つからない・失敗", () => {
  it("gone は見つからない", () => {
    const { opening } = setup({ kind: "gone" });
    opening.start();
    expect(opening.view().kind).toBe("not-found");
  });

  it("取得の失敗は失敗の表示で、自動でやり直さず、再試行で取り直す", async () => {
    const { opening, fake, online } = setup();
    opening.start();

    fake.calls[0].resolve("error");
    await settle();
    const failed = opening.view().kind;
    const watched = online.whenOnline.mock.calls.length;
    opening.retry();

    expect(failed).toBe("error");
    expect(watched).toBe(0);
    expect(fake.records.refresh).toHaveBeenCalledTimes(2);
    expect(opening.view().kind).toBe("loading");
  });
});

describe("延期(作成が未確定)", () => {
  it("延期の後に作成が確定しても呼び直さず、表示を保つ", async () => {
    // Given
    const { opening, fake } = setup(shown());
    opening.start();
    fake.calls[0].resolve("deferred");
    await settle();

    // When
    fake.notify();

    // Then
    expect(fake.records.refresh).toHaveBeenCalledOnce();
    expect(opening.view().kind).toBe("shown");
  });

  it("延期の後に作成が拒否されて表示できる内容が無くなると呼び直し、その結果で見つからないを出す", async () => {
    // Given
    const { opening, fake } = setup(shown());
    opening.start();
    fake.calls[0].resolve("deferred");
    await settle();

    // When
    fake.notify({ kind: "unready", missing: "round" });
    fake.calls[1].resolve("ok");
    await settle();
    fake.notify({ kind: "gone" });

    // Then
    expect(fake.records.refresh).toHaveBeenCalledTimes(2);
    expect(opening.view().kind).toBe("not-found");
  });

  it("延期の結果が届く前に作成が拒否されていても、結果が届いた時点で呼び直す", async () => {
    // Given
    const { opening, fake } = setup(shown());
    opening.start();
    fake.notify({ kind: "unready", missing: "round" });

    // When
    fake.calls[0].resolve("deferred");
    await settle();

    // Then
    expect(fake.records.refresh).toHaveBeenCalledTimes(2);
    expect(opening.view().kind).toBe("loading");
  });
});

describe("通信の復帰", () => {
  it("オフラインの表示の間だけ復帰を待ち、復帰で呼び直す", async () => {
    const { opening, fake, online } = setup();
    opening.start();

    fake.calls[0].resolve("offline");
    await settle();
    const shownOffline = opening.view().kind;
    const waiting = online.waiting.size;
    online.online();

    expect(shownOffline).toBe("offline");
    expect(waiting).toBe(1);
    expect(fake.records.refresh).toHaveBeenCalledTimes(2);
    expect(opening.view().kind).toBe("loading");
  });

  it("復帰を待つ間に表示が変わると、待ちをやめる", async () => {
    const { opening, fake, online } = setup();
    opening.start();
    fake.calls[0].resolve("offline");
    await settle();

    fake.notify(shown());

    expect(online.waiting.size).toBe(0);
  });

  it("オンラインならすぐ呼ばれる待ちでも、二重に待たない", async () => {
    const { opening, fake, online } = setup();
    online.whenOnline.mockImplementationOnce((listener: () => void) => {
      listener();
      return () => {};
    });
    opening.start();

    fake.calls[0].resolve("offline");
    await settle();

    expect(fake.records.refresh).toHaveBeenCalledTimes(2);
    expect(online.waiting.size).toBe(0);
  });
});

describe("的の一覧が無い", () => {
  it("unready(targetFaces)では的の一覧を1度だけ取得し、その結果で表示を決める", async () => {
    const { opening, fake, faces } = setup({
      kind: "unready",
      missing: "targetFaces",
    });
    opening.start();
    fake.calls[0].resolve("ok");
    await settle();
    fake.notify();

    faces.calls[0].resolve({ status: "offline" });
    await settle();

    expect(faces.fetch).toHaveBeenCalledTimes(1);
    expect(opening.view().kind).toBe("offline");
  });

  it("再試行は、的も取り直す", async () => {
    const { opening, fake, faces } = setup({
      kind: "unready",
      missing: "targetFaces",
    });
    opening.start();
    faces.calls[0].resolve({ status: "error" });
    await settle();
    const failed = opening.view().kind;

    opening.retry();

    expect(failed).toBe("error");
    expect(faces.fetch).toHaveBeenCalledTimes(2);
    expect(fake.records.refresh).toHaveBeenCalledTimes(2);
    expect(opening.view().kind).toBe("loading");
  });
});

describe("別のラウンドへ移り、離れた後に結果が届く", () => {
  it("止めた後は、購読と復帰の待ちをやめ、届いた結果を使わず、知らせない", async () => {
    const { opening, fake, faces, online, changed } = setup({
      kind: "unready",
      missing: "targetFaces",
    });
    opening.start();
    fake.calls[0].resolve("offline");
    await settle();
    opening.retry();
    changed.mockClear();

    opening.stop();
    fake.calls[1].resolve("error");
    faces.calls[0].resolve({ status: "error" });
    await settle();
    fake.notify();
    opening.retry();
    online.online();

    expect(fake.listeners.size).toBe(0);
    expect(online.waiting.size).toBe(0);
    expect(changed).not.toHaveBeenCalled();
    expect(fake.records.refresh).toHaveBeenCalledTimes(2);
  });

  it("購読をやめた者には知らせない", () => {
    const { opening, fake } = setup();
    const listener = vi.fn();
    const unwatch = opening.watch(listener);
    opening.start();
    listener.mockClear();

    unwatch();
    fake.notify(shown());

    expect(listener).not.toHaveBeenCalled();
  });
});
