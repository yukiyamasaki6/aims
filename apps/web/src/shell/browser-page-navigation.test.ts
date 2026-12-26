import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrowserPageNavigation } from ".";

const originalLocation = window.location;

// location.assign・replace・reloadをjsdomで観測するため、今のlocationを写して差し替える。
function stubLocation(overrides: Partial<Location>) {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...originalLocation, ...overrides },
  });
}

// 始めた移動の持ち主の後始末。履歴を戻す前に、`popstate`の購読を外す。
let stop: (() => void) | undefined;

afterEach(() => {
  stop?.();
  stop = undefined;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: originalLocation,
  });
  window.history.replaceState(null, "", "/");
});

// 準備の結果が届く時機をテストが決める移動の持ち主。準備の`key`は、行き先のパスにする。
function setup() {
  const replies: { path: string; resolve: (value: string) => void }[] = [];
  const prepare = vi.fn((path: string) => {
    const reply = Promise.withResolvers<string>();
    const key = new URL(path, window.location.href).pathname;
    replies.push({ path: key, resolve: reply.resolve });
    return { key, result: reply.promise };
  });
  const navigation = createBrowserPageNavigation(prepare);
  return {
    navigation,
    prepare,
    start: () => {
      stop = navigation.start();
      return stop;
    },
    // その経路の準備を終え、続く処理を進める。
    async arrive(path: string, value = `${path}の内容`) {
      for (const reply of replies) {
        if (reply.path === path) reply.resolve(value);
      }
      await flush();
    },
  };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// 履歴を1つ戻り、`popstate`が届くまで待つ。
function back() {
  return new Promise<void>((resolve) => {
    window.addEventListener("popstate", () => resolve(), { once: true });
    window.history.back();
  });
}

const currentUrl = () =>
  window.location.pathname + window.location.search + window.location.hash;

describe("createBrowserPageNavigation", () => {
  it("準備が要らない画面へのgoは、呼んだその場でURLを変えて履歴を積み、真で解決する", async () => {
    // Given
    window.history.replaceState(null, "", "/rounds");
    const before = window.history.length;

    // When
    const moved = createBrowserPageNavigation(() => null).go("/rounds/abc");

    // Then
    expect(window.location.pathname).toBe("/rounds/abc");
    expect(window.history.length).toBe(before + 1);
    expect(await moved).toBe(true);
  });

  it("準備が要らない画面へのreplaceは、呼んだその場で今の履歴をその経路に置き換え、履歴を積まず、真で解決する", async () => {
    // Given
    window.history.replaceState(null, "", "/rounds/abc");
    const before = window.history.length;

    // When
    const moved = createBrowserPageNavigation(() => null).replace(
      "/rounds?from=x",
    );

    // Then
    expect(window.location.pathname + window.location.search).toBe(
      "/rounds?from=x",
    );
    expect(window.history.length).toBe(before);
    expect(await moved).toBe(true);
  });

  it("loadは、その経路のページ全体を履歴を積むlocation.assignで読み込む", () => {
    // Given
    const assign = vi.fn();
    stubLocation({ assign });

    // When
    createBrowserPageNavigation(() => null).load("/rounds/new");

    // Then
    expect(assign).toHaveBeenCalledExactlyOnceWith("/rounds/new");
  });

  it("loadReplacingは、その経路のページ全体を履歴を残さないlocation.replaceで読み込む", () => {
    // Given
    const assign = vi.fn();
    const replace = vi.fn();
    stubLocation({ assign, replace });

    // When
    createBrowserPageNavigation(() => null).loadReplacing("/signin");

    // Then
    expect(replace).toHaveBeenCalledExactlyOnceWith("/signin");
    expect(assign).not.toHaveBeenCalled();
  });

  it("reloadは、location.reloadで今の文書を読み込み直す", () => {
    // Given
    const reload = vi.fn();
    stubLocation({ reload });

    // When
    createBrowserPageNavigation(() => null).reload();

    // Then
    expect(reload).toHaveBeenCalledOnce();
  });

  it("hereは、パス、クエリ、ハッシュをつなげて返す", () => {
    // Given
    window.history.replaceState(null, "", "/rounds/new?a=1#settings/account");

    // When
    const here = createBrowserPageNavigation(() => null).here();

    // Then
    expect(here).toBe("/rounds/new?a=1#settings/account");
  });

  describe("行き先の準備", () => {
    it("準備が値で済む画面へのgoは、呼んだその場でURLを変え、その値をarrivalで返す", async () => {
      // Given
      window.history.replaceState(null, "", "/rounds");
      const navigation = createBrowserPageNavigation(() => ({
        key: "round-1",
        result: "手元の内容",
      }));

      // When
      const moved = navigation.go("/rounds/abc");
      const urlOnCall = currentUrl();

      // Then
      expect(urlOnCall).toBe("/rounds/abc");
      expect(navigation.arrival("round-1")).toBe("手元の内容");
      expect(navigation.waiting()).toBe(false);
      expect(await moved).toBe(true);
    });

    it.each([
      ["go", 1],
      ["replace", 0],
    ] as const)(
      "準備を待つ%sは、届くまでURLと履歴を変えずに待ち、届くと移って真で解決する(履歴の増分%i)",
      async (method, added) => {
        // Given
        window.history.replaceState(null, "", "/rounds");
        const before = window.history.length;
        const { navigation, arrive } = setup();
        const moved = navigation[method]("/teams/a");
        await flush();
        expect(currentUrl()).toBe("/rounds");
        expect(window.history.length).toBe(before);
        expect(navigation.waiting()).toBe(true);

        // When
        await arrive("/teams/a");

        // Then
        expect(currentUrl()).toBe("/teams/a");
        expect(window.history.length).toBe(before + added);
        expect(await moved).toBe(true);
        expect(navigation.arrival("/teams/a")).toBe("/teams/aの内容");
        expect(navigation.waiting()).toBe(false);
      },
    );
  });

  describe("後勝ち", () => {
    type Navigation = ReturnType<typeof setup>["navigation"];

    it.each<[string, (navigation: Navigation) => unknown, string]>([
      [
        "別のgo",
        (navigation) => {
          void navigation.go("/teams/b");
        },
        "/rounds/history",
      ],
      ["begin", (navigation) => navigation.begin(), "/rounds/history"],
      ["戻る", () => back(), "/rounds"],
    ])(
      "準備の間に%sがあれば、前のgoは偽で解決し、後から届いてもURLを変えない",
      async (_name, operate, urlAfter) => {
        // Given
        window.history.replaceState(null, "", "/rounds");
        window.history.pushState(null, "", "/rounds/history");
        const { navigation, start, arrive } = setup();
        start();
        const moved = navigation.go("/teams/a");

        // When
        await operate(navigation);
        await arrive("/teams/a");

        // Then
        expect(await moved).toBe(false);
        expect(currentUrl()).toBe(urlAfter);
        expect(navigation.arrival("/teams/a")).toBeNull();
      },
    );

    it("beginが返す関数は、次の操作が始まるまで真で、始まると偽になる", () => {
      // Given
      const { navigation } = setup();
      const isLast = navigation.begin();
      const beforeNext = isLast();

      // When
      const isNextLast = navigation.begin();

      // Then
      expect(beforeNext).toBe(true);
      expect(isLast()).toBe(false);
      expect(isNextLast()).toBe(true);
    });

    it("待つ先が替わる間も、待ちが途切れない", async () => {
      // Given
      window.history.replaceState(null, "", "/rounds");
      const { navigation, arrive } = setup();
      void navigation.go("/teams/a");
      const waitings: boolean[] = [];
      const unwatch = navigation.watch(() =>
        waitings.push(navigation.waiting()),
      );

      // When
      const moved = navigation.go("/teams/b");
      waitings.push(navigation.waiting());
      unwatch();
      await arrive("/teams/b");

      // Then
      expect(waitings).not.toContain(false);
      expect(await moved).toBe(true);
      expect(currentUrl()).toBe("/teams/b");
    });

    it.each([
      ["URLが同じ", "/teams/a"],
      ["ハッシュだけ違う", "/teams/a#settings"],
    ])(
      "準備を待つgoの間に%spopstateがあれば、goをやめ、今の画面の結果は保って準備し直さない",
      async (_name, later) => {
        // Given
        window.history.replaceState(null, "", "/teams/a");
        window.history.pushState(null, "", later);
        const { navigation, prepare, start, arrive } = setup();
        start();
        await arrive("/teams/a");
        const moved = navigation.go("/teams/b");
        const prepared = prepare.mock.calls.length;

        // When
        await back();
        await arrive("/teams/b");

        // Then
        expect(await moved).toBe(false);
        expect(currentUrl()).toBe("/teams/a");
        expect(navigation.arrival("/teams/a")).toBe("/teams/aの内容");
        expect(prepare).toHaveBeenCalledTimes(prepared);
      },
    );

    it("準備を待つgoの間にrewriteしても、goをやめず、届くと移る", async () => {
      // Given
      window.history.replaceState(null, "", "/rounds/history?return=1");
      const { navigation, arrive } = setup();
      const moved = navigation.go("/teams/a");

      // When
      navigation.rewrite("/rounds/history");
      const rewritten = currentUrl();
      await arrive("/teams/a");

      // Then
      expect(rewritten).toBe("/rounds/history");
      expect(await moved).toBe(true);
      expect(currentUrl()).toBe("/teams/a");
    });
  });

  describe("今の画面の準備", () => {
    it("startは、今のURLを1回準備し、届くと知らせて、keyが一致するarrivalだけが値を返す", async () => {
      // Given
      window.history.replaceState(null, "", "/teams/a");
      const { navigation, prepare, start, arrive } = setup();
      const listener = vi.fn();
      navigation.watch(listener);
      start();
      expect(navigation.arrival("/teams/a")).toBeNull();
      expect(navigation.waiting()).toBe(true);
      listener.mockClear();

      // When
      await arrive("/teams/a");

      // Then
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalled();
      expect(navigation.arrival("/teams/a")).toBe("/teams/aの内容");
      expect(navigation.arrival("/teams/b")).toBeNull();
      expect(navigation.waiting()).toBe(false);
    });

    it("startの後始末の後は、popstateで準備しない", async () => {
      // Given
      window.history.replaceState(null, "", "/teams/a");
      window.history.pushState(null, "", "/teams/b");
      const { prepare, start } = setup();
      const end = start();
      end();

      // When
      await back();
      await flush();

      // Then
      expect(prepare).toHaveBeenCalledTimes(1);
    });

    it.each<
      [string, (navigation: ReturnType<typeof setup>["navigation"]) => unknown]
    >([
      ["begin", (navigation) => navigation.begin()],
      ["rewrite", (navigation) => navigation.rewrite("/teams/a?from=x")],
    ])(
      "startの準備の間に%sがあっても、準備を捨てない",
      async (_name, operate) => {
        // Given
        window.history.replaceState(null, "", "/teams/a");
        const { navigation, start, arrive } = setup();
        start();

        // When
        operate(navigation);
        await arrive("/teams/a");

        // Then
        expect(navigation.arrival("/teams/a")).toBe("/teams/aの内容");
      },
    );

    it("URLの違うpopstateでは、前の結果を捨て、新しいURLを1回準備する", async () => {
      // Given
      window.history.replaceState(null, "", "/teams/a");
      window.history.pushState(null, "", "/teams/b");
      const { navigation, prepare, start, arrive } = setup();
      start();
      await arrive("/teams/b");
      expect(navigation.arrival("/teams/b")).toBe("/teams/bの内容");

      // When
      await back();
      const dropped = navigation.arrival("/teams/b");
      await arrive("/teams/a");

      // Then
      expect(dropped).toBeNull();
      expect(prepare).toHaveBeenCalledTimes(2);
      expect(navigation.arrival("/teams/a")).toBe("/teams/aの内容");
    });

    it("持ち主を通らずに外へ出てleaveした後、戻る操作で同じURLへ戻ると、準備し直し、届くまで前の結果を返さない", async () => {
      // Given
      window.history.replaceState(null, "", "/teams/a");
      const { navigation, prepare, start, arrive } = setup();
      start();
      await arrive("/teams/a", "前の内容");
      window.history.pushState(null, "", "/");
      navigation.leave();

      // When
      await back();
      const beforeArrival = navigation.arrival("/teams/a");
      await arrive("/teams/a", "新しい内容");

      // Then
      expect(beforeArrival).toBeNull();
      expect(prepare).toHaveBeenCalledTimes(2);
      expect(navigation.arrival("/teams/a")).toBe("新しい内容");
    });

    it("URLの違うpopstateの前に始めた準備が後から届いても、使わない", async () => {
      // Given
      window.history.replaceState(null, "", "/teams/a");
      window.history.pushState(null, "", "/teams/b");
      const { navigation, start, arrive } = setup();
      start();
      await back();

      // When
      await arrive("/teams/b");

      // Then
      expect(navigation.arrival("/teams/b")).toBeNull();
      expect(navigation.waiting()).toBe(true);
    });

    it.each([
      ["ハッシュだけ違うpopstate", "/teams/a", null],
      [
        "rewriteの後の、ハッシュだけ違うpopstate",
        "/teams/a?from=x",
        "/teams/a",
      ],
    ])("%sでは、準備し直さず、結果を保つ", async (_name, url, rewritten) => {
      // Given
      window.history.replaceState(null, "", url);
      const { navigation, prepare, start, arrive } = setup();
      start();
      await arrive("/teams/a");
      if (rewritten !== null) navigation.rewrite(rewritten);
      window.history.pushState(null, "", `${currentUrl()}#settings`);

      // When
      await back();
      await flush();

      // Then
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(navigation.arrival("/teams/a")).toBe("/teams/aの内容");
    });
  });

  it("着いた後の待ちが2つあれば、両方終えるまで待ちが続く", () => {
    // Given
    const { navigation } = setup();
    const endFirst = navigation.wait();
    const endSecond = navigation.wait();

    // When
    endFirst();
    const waitingWithOne = navigation.waiting();
    endSecond();

    // Then
    expect(waitingWithOne).toBe(true);
    expect(navigation.waiting()).toBe(false);
  });
});
