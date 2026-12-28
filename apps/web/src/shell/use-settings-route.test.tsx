import { act, renderHook, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHANGE_EMAIL_HASH,
  CHANGE_USER_NAME_HASH,
  DELETE_ACCOUNT_HASH,
  SETTINGS_ACCOUNT_HASH,
  SETTINGS_HASH,
  SETTINGS_LEGAL_HASH,
  SETTINGS_NOTICES_HASH,
} from "@/routes";
import { useSettingsRoute } from ".";

// jsdomの実のhistoryとlocationを使う。開く前の画面は、印の付いた状態を持つ履歴の項目で表す。
const BASE_STATE = { base: true };

beforeEach(() => {
  window.history.replaceState(BASE_STATE, "", "/rounds");
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setup() {
  return renderHook(() => useSettingsRoute());
}

// 履歴の項目だけを足して、読み込み時に開いたパネルを作る(アドレス欄や再読み込みで直接開いた項目)。
// jsdomはハッシュの代入のhashchangeを後の回で届けるため、届くのを待ってから描画する。実のブラウザの読み込みでは、このイベントは起きない。
async function openedAtLoad(hash: string) {
  const changed = new Promise<void>((resolve) =>
    window.addEventListener("hashchange", () => resolve(), { once: true }),
  );
  window.location.hash = hash;
  await changed;
}

describe("useSettingsRoute", () => {
  describe("表示", () => {
    it("事前描画では、ハッシュが設定でも閉じている", async () => {
      // Given
      await openedAtLoad(SETTINGS_ACCOUNT_HASH);
      const Probe = () => String(useSettingsRoute().view);

      // When
      const html = renderToString(<Probe />);

      // Then
      expect(html).toBe("null");
    });

    it("マウントの後、ハッシュが設定を指していれば、その表示で開く", async () => {
      // Given
      await openedAtLoad(CHANGE_EMAIL_HASH);

      // When
      const { result } = setup();

      // Then
      expect(result.current.view).toBe("email");
    });

    it("マウントの後、ハッシュがユーザー名の変更を指していれば、その表示で開く", async () => {
      // Given
      await openedAtLoad(CHANGE_USER_NAME_HASH);

      // When
      const { result } = setup();

      // Then
      expect(result.current.view).toBe("user-name");
    });
  });

  describe("開く・移る", () => {
    it("開くと、分類「アカウント」のハッシュで段数1の状態を積む", () => {
      // Given
      const { result } = setup();
      const { pathname, search } = window.location;
      const pushState = vi.spyOn(window.history, "pushState");

      // When
      act(() => result.current.open());

      // Then
      expect(result.current.view).toBe("account");
      expect(window.location.hash).toBe(SETTINGS_ACCOUNT_HASH);
      expect(window.location.pathname).toBe(pathname);
      expect(window.location.search).toBe(search);
      expect(pushState).toHaveBeenCalledTimes(1);
      expect(pushState).toHaveBeenCalledWith(
        { settingsDepth: 1 },
        "",
        `${pathname}${search}${SETTINGS_ACCOUNT_HASH}`,
      );
      expect(window.history.state).toMatchObject({ settingsDepth: 1 });
    });

    it("履歴の状態が無い(null)画面から開いても、段数1の状態を積んで開く", () => {
      // Given
      window.history.replaceState(null, "", "/rounds");
      const { result } = setup();

      // When
      act(() => result.current.open());

      // Then
      expect(result.current.view).toBe("account");
      expect(window.history.state).toMatchObject({ settingsDepth: 1 });
    });

    it("項目の画面へ移ると、段数を1足した状態を積み、その表示で開く", () => {
      // Given
      const { result } = setup();
      act(() => result.current.open());

      // When
      act(() => result.current.move("delete-account"));

      // Then
      expect(result.current.view).toBe("delete-account");
      expect(window.location.hash).toBe(DELETE_ACCOUNT_HASH);
      expect(window.history.state).toMatchObject({ settingsDepth: 2 });
    });

    it.each([
      ["notices", SETTINGS_NOTICES_HASH],
      ["legal", SETTINGS_LEGAL_HASH],
    ] as const)(
      "分類%sへ切り替えると、履歴を積まずに今の項目を%sに置き換え、段数を保つ",
      (view, hash) => {
        // Given
        const { result } = setup();
        act(() => result.current.open());
        const length = window.history.length;

        // When
        act(() => result.current.move(view));

        // Then
        expect(result.current.view).toBe(view);
        expect(window.location.hash).toBe(hash);
        expect(window.history.length).toBe(length);
        expect(window.history.state).toMatchObject({ settingsDepth: 1 });
      },
    );

    it("今と同じ表示への移る操作は、履歴を積まない", () => {
      // Given
      const { result } = setup();
      act(() => result.current.open());
      const length = window.history.length;

      // When
      act(() => result.current.move("account"));

      // Then
      expect(window.history.length).toBe(length);
      expect(window.history.state).toMatchObject({ settingsDepth: 1 });
    });

    it("開いている間の開く操作は、履歴を積まない", () => {
      // Given
      const { result } = setup();
      act(() => result.current.open());
      const length = window.history.length;

      // When
      act(() => result.current.open());

      // Then
      expect(window.history.length).toBe(length);
      expect(window.history.state).toMatchObject({ settingsDepth: 1 });
    });
  });

  describe("項目の画面から戻る", () => {
    it("積んだ項目の画面で戻ると、履歴を1つ戻って分類「アカウント」の表示になる", async () => {
      // Given
      const { result } = setup();
      act(() => result.current.open());
      act(() => result.current.move("email"));

      // When
      act(() => result.current.back());

      // Then
      await waitFor(() => expect(result.current.view).toBe("account"));
      expect(window.history.state).toMatchObject({ settingsDepth: 1 });
    });

    it("読み込み時に開いた項目の画面で戻ると、履歴を増やさず、分類「アカウント」へ置き換える", async () => {
      // Given
      await openedAtLoad(CHANGE_EMAIL_HASH);
      const { result } = setup();
      const length = window.history.length;

      // When
      act(() => result.current.back());

      // Then
      expect(result.current.view).toBe("account");
      expect(window.location.hash).toBe(SETTINGS_ACCOUNT_HASH);
      expect(window.history.length).toBe(length);
    });
  });

  describe("正規化", () => {
    it.each([SETTINGS_HASH, "#settings/unknown", "#settings/account/"])(
      "%sで開くと、履歴を増やさず、分類「アカウント」のハッシュへ置き換える",
      async (hash) => {
        // Given
        await openedAtLoad(hash);
        const length = window.history.length;

        // When
        const { result } = setup();

        // Then
        expect(result.current.view).toBe("account");
        expect(window.location.hash).toBe(SETTINGS_ACCOUNT_HASH);
        expect(window.history.length).toBe(length);
      },
    );

    it("設定でないハッシュ(#settingsfoo)は、履歴にもハッシュにも触れず、閉じている", async () => {
      // Given
      await openedAtLoad("#settingsfoo");
      const replaceState = vi.spyOn(window.history, "replaceState");

      // When
      const { result } = setup();

      // Then
      expect(result.current.view).toBeNull();
      expect(replaceState).not.toHaveBeenCalled();
      expect(window.location.hash).toBe("#settingsfoo");
    });

    it("積んだ項目のハッシュが存在しない項目に書き換わると、段数を保ったまま分類「アカウント」へ置き換える", async () => {
      // Given
      const { result } = setup();
      act(() => result.current.open());
      window.history.replaceState(
        window.history.state,
        "",
        "#settings/unknown",
      );

      // When
      act(() => {
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      });

      // Then
      await waitFor(() =>
        expect(window.location.hash).toBe(SETTINGS_ACCOUNT_HASH),
      );
      expect(window.history.state).toMatchObject({ settingsDepth: 1 });
    });
  });

  describe("閉じる", () => {
    it.each([
      [1, []],
      [3, ["email", "delete-account"]],
    ] as const)(
      "開く前の画面から開いて、段数%sで閉じると、段数だけ戻って開く前の画面へ戻る",
      async (_depth, moves) => {
        // Given
        const { result } = setup();
        act(() => result.current.open());
        for (const view of moves) act(() => result.current.move(view));

        // When
        act(() => {
          result.current.close();
        });
        await waitFor(() => expect(result.current.view).toBeNull());

        // Then
        expect(window.location.hash).toBe("");
        expect(window.history.state).toEqual(BASE_STATE);
      },
    );

    it("戻って閉じた後に、もう一度開ける", async () => {
      // Given
      const { result } = setup();
      act(() => result.current.open());
      act(() => result.current.move("email"));
      act(() => {
        result.current.close();
      });
      await waitFor(() => expect(result.current.view).toBeNull());

      // When
      act(() => result.current.open());

      // Then
      expect(result.current.view).toBe("account");
      expect(window.history.state).toMatchObject({ settingsDepth: 1 });
    });

    it("読み込み時に開いたパネルを閉じると、戻らずにハッシュだけを外す", async () => {
      // Given
      await openedAtLoad(SETTINGS_ACCOUNT_HASH);
      const { result } = setup();
      const length = window.history.length;
      const go = vi.spyOn(window.history, "go");

      // When
      act(() => {
        result.current.close();
      });

      // Then
      expect(result.current.view).toBeNull();
      expect(window.location.hash).toBe("");
      expect(window.history.length).toBe(length);
      expect(go).not.toHaveBeenCalled();
    });

    it("読み込み時に開き、中で2回移った後に閉じると、2つ戻り、起点のハッシュを外して閉じる", async () => {
      // Given
      await openedAtLoad(SETTINGS_ACCOUNT_HASH);
      const { result } = setup();
      act(() => result.current.move("email"));
      act(() => result.current.move("delete-account"));

      // When
      act(() => {
        result.current.close();
      });
      await waitFor(() => expect(result.current.view).toBeNull());

      // Then
      expect(window.location.hash).toBe("");
      expect(window.location.pathname).toBe("/rounds");
    });

    it("再読み込みの前に積んだ履歴の項目でも、その段数だけ戻って閉じる", () => {
      // Given
      window.history.replaceState(
        { settingsDepth: 2 },
        "",
        SETTINGS_ACCOUNT_HASH,
      );
      const { result } = setup();
      const go = vi.spyOn(window.history, "go").mockImplementation(() => {});

      // When
      act(() => {
        result.current.close();
      });

      // Then
      expect(go).toHaveBeenCalledExactlyOnceWith(-2);
    });
  });

  describe("閉じ終わり", () => {
    // 返り値が解決したかを、後から読めるようにする。
    function track(done: Promise<unknown>) {
      const state = { settled: false };
      void done.then(() => {
        state.settled = true;
      });
      return state;
    }

    // 解決した時点のハッシュと履歴の状態を返す。
    const capture = (done: Promise<void>) =>
      done.then(() => ({
        hash: window.location.hash,
        state: window.history.state as unknown,
      }));

    it("戻って閉じるとき、着いて開く前の状態になってから解決する", async () => {
      // Given
      const { result } = setup();
      act(() => result.current.open());

      // When
      let done: Promise<unknown> = Promise.resolve();
      let state = { settled: false };
      act(() => {
        done = capture(result.current.close());
        state = track(done);
      });
      const immediately = state.settled;

      // Then
      expect(immediately).toBe(false);
      await expect(done).resolves.toEqual({ hash: "", state: BASE_STATE });
    });

    it("読み込み時に開いて移った後に閉じると、起点のハッシュを外してから解決する", async () => {
      // Given
      await openedAtLoad(SETTINGS_ACCOUNT_HASH);
      const { result } = setup();
      act(() => result.current.move("email"));
      act(() => result.current.move("delete-account"));

      // When
      let done: Promise<unknown> = Promise.resolve();
      act(() => {
        done = capture(result.current.close());
      });

      // Then
      await expect(done).resolves.toMatchObject({ hash: "" });
      await waitFor(() => expect(result.current.view).toBeNull());
    });

    it("読み込み時に開いたパネルを閉じると、戻らずにハッシュを外して解決する", async () => {
      // Given
      await openedAtLoad(SETTINGS_ACCOUNT_HASH);
      const { result } = setup();
      const go = vi.spyOn(window.history, "go");

      // When
      let done = Promise.resolve();
      act(() => {
        done = result.current.close();
      });

      // Then
      await expect(done).resolves.toBeUndefined();
      expect(window.location.hash).toBe("");
      expect(go).not.toHaveBeenCalled();
    });

    it.each(["", "#team-settings/members"])(
      "閉じる時点のハッシュが自分のものでない(「%s」)なら、何もせずに解決する",
      async (hash) => {
        // Given
        const { result } = setup();
        act(() => result.current.open());
        // 描画の表示は開いたままで、ハッシュだけが替わった状態にする。
        window.history.replaceState(window.history.state, "", `/rounds${hash}`);
        const go = vi.spyOn(window.history, "go");
        const replaceState = vi.spyOn(window.history, "replaceState");

        // When
        let done = Promise.resolve();
        act(() => {
          done = result.current.close();
        });

        // Then
        await expect(done).resolves.toBeUndefined();
        expect(go).not.toHaveBeenCalled();
        expect(replaceState).not.toHaveBeenCalled();
        expect(window.location.hash).toBe(hash);
      },
    );

    it("戻りが着く前にもう一度閉じると、戻りは1回で、2つ目も着くまで解決しない", async () => {
      // Given
      const { result } = setup();
      act(() => result.current.open());
      const go = vi.spyOn(window.history, "go");

      // When
      let second = Promise.resolve();
      let state = { settled: false };
      act(() => {
        result.current.close();
        second = result.current.close();
        state = track(second);
      });
      await Promise.resolve();
      const immediately = state.settled;

      // Then
      expect(immediately).toBe(false);
      await expect(second).resolves.toBeUndefined();
      expect(window.location.hash).toBe("");
      expect(go).toHaveBeenCalledTimes(1);
    });

    it("ほかのパネルの段数だけを持つ項目では、戻らずにハッシュだけを外す", () => {
      // Given
      window.history.replaceState(
        { teamSettingsDepth: 2 },
        "",
        SETTINGS_ACCOUNT_HASH,
      );
      const { result } = setup();
      const go = vi.spyOn(window.history, "go");

      // When
      act(() => {
        result.current.close();
      });

      // Then
      expect(go).not.toHaveBeenCalled();
      expect(window.location.hash).toBe("");
    });
  });

  describe("ブラウザの戻る・進む", () => {
    it("分類の表示からさらに戻ると、閉じる", async () => {
      // Given
      const { result } = setup();
      act(() => result.current.open());
      act(() => result.current.move("email"));
      act(() => window.history.back());
      await waitFor(() => expect(result.current.view).toBe("account"));

      // When
      act(() => window.history.back());

      // Then
      await waitFor(() => expect(result.current.view).toBeNull());
    });

    it("閉じた後に進むと、開き直す", async () => {
      // Given
      const { result } = setup();
      act(() => result.current.open());
      act(() => window.history.back());
      await waitFor(() => expect(result.current.view).toBeNull());

      // When
      act(() => window.history.forward());

      // Then
      await waitFor(() => expect(result.current.view).toBe("account"));
    });

    it("ハッシュを書き換えると、表示が追従する", async () => {
      // Given
      const { result } = setup();

      // When
      act(() => {
        window.location.hash = DELETE_ACCOUNT_HASH;
      });

      // Then
      await waitFor(() => expect(result.current.view).toBe("delete-account"));
    });

    it("ハッシュを外すと、閉じる", async () => {
      // Given
      const { result } = setup();
      act(() => {
        window.location.hash = DELETE_ACCOUNT_HASH;
      });
      await waitFor(() => expect(result.current.view).toBe("delete-account"));

      // When
      act(() => {
        window.location.hash = "";
      });

      // Then
      await waitFor(() => expect(result.current.view).toBeNull());
    });
  });

  describe("連続した操作", () => {
    it("閉じる操作の戻りが着く前の移る・戻る操作は、履歴を動かさない", async () => {
      // Given
      const { result } = setup();
      act(() => result.current.open());
      act(() => result.current.move("email"));
      const pushState = vi.spyOn(window.history, "pushState");
      const replaceState = vi.spyOn(window.history, "replaceState");
      const back = vi.spyOn(window.history, "back");

      // When
      act(() => {
        result.current.close();
        result.current.move("notices");
        result.current.move("delete-account");
        result.current.back();
      });
      await waitFor(() => expect(result.current.view).toBeNull());

      // Then
      expect(pushState).not.toHaveBeenCalled();
      expect(replaceState).not.toHaveBeenCalled();
      expect(back).not.toHaveBeenCalled();
      expect(window.history.state).toEqual(BASE_STATE);
    });

    it("閉じる操作の戻りが着く前にもう一度閉じても、戻りは1回だけである", async () => {
      // Given
      const { result } = setup();
      act(() => result.current.open());
      const go = vi.spyOn(window.history, "go");

      // When
      act(() => {
        result.current.close();
        result.current.close();
      });
      await waitFor(() => expect(result.current.view).toBeNull());

      // Then
      expect(go).toHaveBeenCalledTimes(1);
    });
  });
});
