// 開く手順の時系列。記録の持ち主は、取得の結果を届ける時点と、ラウンドの値・通知をテストが決める偽物にする。
import { describe, expect, it, vi } from "vitest";
import type { FetchResult } from "@/action";
import type { RefreshResult, RoundView } from "../ledger";
import { seedTargetFaces } from "../rules/target-face-test-helpers";
import { createRoundOpening, openingViewOf } from "./opening";

const ROUND_ID = "round-1";
const FACES = seedTargetFaces();

function shown(targetFaceId = FACES[0].id): RoundView {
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
          target_face_id: targetFaceId,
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

describe("R-D4・R-D6 開いたとき", () => {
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

describe("R-D7 見つからない・失敗", () => {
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

describe("R-B4・R-B6 延期(作成が未確定)", () => {
  it("延期が返った後は、そのラウンドの次の通知で呼び直し、延期以外が返ると止める", async () => {
    const { opening, fake } = setup(shown());
    opening.start();

    fake.calls[0].resolve("deferred");
    await settle();
    fake.notify();
    fake.calls[1].resolve("ok");
    await settle();
    fake.notify();

    expect(fake.records.refresh).toHaveBeenCalledTimes(2);
  });

  it("実行中に作成の確定の通知が届くと、延期が返った時点でもう1度呼ぶ。同時に実行中の取得は1つまで", async () => {
    // Given: 作成が未確定の間に開き、取得が実行中である。
    const { opening, fake } = setup(shown());
    opening.start();

    // When: 実行中に作成の確定が届き(通知)、その後に延期が返る。
    fake.notify();
    fake.notify();
    const duringFlight = fake.records.refresh.mock.calls.length;
    fake.calls[0].resolve("deferred");
    await settle();
    fake.calls[1].resolve("ok");
    await settle();

    // Then: 通知の時点では呼ばず、延期が返った時点で1度だけ呼び直し、表示を保つ。
    expect(duringFlight).toBe(1);
    expect(fake.records.refresh).toHaveBeenCalledTimes(2);
    expect(opening.view().kind).toBe("shown");
  });

  it("実行中に作成の拒否の通知が届くと、延期が返った時点で呼び直し、見つからないを出す", async () => {
    // Given
    const { opening, fake } = setup(shown());
    opening.start();

    // When: 実行中に作成が拒否され(通知でgoneになる)、その後に延期が返る。
    fake.notify({ kind: "gone" });
    fake.calls[0].resolve("deferred");
    await settle();
    fake.calls[1].resolve("not-found");
    await settle();

    // Then
    expect(fake.records.refresh).toHaveBeenCalledTimes(2);
    expect(opening.view().kind).toBe("not-found");
  });

  it("実行中に通知が無ければ、延期が返っても呼び直さない", async () => {
    const { opening, fake } = setup(shown());
    opening.start();

    fake.calls[0].resolve("deferred");
    await settle();

    expect(fake.records.refresh).toHaveBeenCalledTimes(1);
  });
});

describe("再試行", () => {
  it("実行中でも新しい取得を始め、前の取得の結果を使わない", async () => {
    const { opening, fake } = setup();
    opening.start();

    opening.retry();
    fake.calls[0].resolve("error");
    await settle();
    const afterOld = opening.view().kind;
    fake.calls[1].resolve("offline");
    await settle();

    expect(fake.records.refresh).toHaveBeenCalledTimes(2);
    expect(afterOld).toBe("loading");
    expect(opening.view().kind).toBe("offline");
  });
});

describe("R-D5 通信の復帰", () => {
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

describe("R-D5 的が足りない", () => {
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

  it("表示する距離の的が一覧に無ければ、表示したまま的を取得する", () => {
    const { opening, faces } = setup(shown("missing-face"));

    opening.start();

    expect(faces.fetch).toHaveBeenCalledTimes(1);
    expect(opening.view().kind).toBe("shown");
  });

  it("的が揃うと取得の印を戻し、再び足りなくなると取り直す", async () => {
    const { opening, fake, faces } = setup(shown("missing-face"));
    opening.start();
    faces.calls[0].resolve({ status: "ok", data: null });
    await settle();

    fake.notify(shown());
    fake.notify(shown("missing-face"));

    expect(faces.fetch).toHaveBeenCalledTimes(2);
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

describe("S-31 別のラウンドへ移り、離れた後に結果が届く", () => {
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
