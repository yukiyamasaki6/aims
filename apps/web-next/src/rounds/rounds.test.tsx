import { render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { DbResponse } from "@/server";
import {
  createFakeConnectivity,
  createFakeUniqueIds,
  createFakeVisibility,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createStorage } from "@/storage";
import {
  createRounds,
  type RoundsDeps,
  RoundsProvider,
  useRoundCardLeave,
  useSavedTargetFaces,
} from ".";
import { useRoundRecords } from "./ledger";
import { resetIndexedDb } from "./ledger/record-storage-test-helpers";
import { flush, USER } from "./ledger/round-records-test-helpers";
import { useReference } from "./reference";
import { seedTargetFace } from "./rules/target-face-test-helpers";

const t = translatorFor("rounds");

const FAILED: DbResponse = { data: null, error: { message: "x" }, status: 500 };
const APPLIED: DbResponse = {
  data: { applied: true, reason: null },
  error: null,
  status: 200,
};

// 入口が渡す依存の形。土台は偽物で、データベースは関数の呼び出しだけが効き、問い合わせは失敗する。
function depsOf() {
  const connectivity = createFakeConnectivity();
  const clock = createManualClock();
  const database = {
    select: vi.fn(async () => FAILED),
    selectRpc: vi.fn(async () => FAILED),
    update: vi.fn(async () => FAILED),
    delete: vi.fn(async () => FAILED),
    rpc: vi.fn(async () => APPLIED),
  };
  const deps: RoundsDeps = {
    storage: createStorage(),
    identity: { read: () => USER },
    content: createContentFetcher({
      sessionReader: createFakeSignedInReader().sessionReader,
      connectivity,
      clock,
    }),
    database: database as unknown as RoundsDeps["database"],
    sessionReader: createFakeSignedInReader().sessionReader,
    connectivity,
    visibility: createFakeVisibility(),
    clock,
    ids: createFakeUniqueIds().ids,
    teams: { fetchPeople: vi.fn() },
    pageNavigation: { go: vi.fn(), replace: vi.fn() },
  };
  return { deps, database };
}

beforeEach(async () => {
  await resetIndexedDb();
  localStorage.clear();
});

describe("createRounds", () => {
  it("生成は、端末の記録の消去を登録するだけで、通信もチームの照会もしない", () => {
    // Given
    const { deps, database } = depsOf();
    const storage = createStorage();

    // When
    createRounds({ ...deps, storage });

    // Then
    expect(storage.unregistered()).not.toContain("aims-sync");
    expect(
      Object.values(database).every((fn) => fn.mock.calls.length === 0),
    ).toBe(true);
    expect(deps.teams.fetchPeople).not.toHaveBeenCalled();
  });

  it("入口と履歴へは、開始、利用者、保存の完了待ち、古い版の通知、読める範囲が変わった通知、的の一覧の取得だけを出す", async () => {
    // Given
    const { deps } = depsOf();
    const rounds = createRounds(deps);

    // When
    rounds.start(USER);
    await rounds.settled();

    // Then
    expect(Object.keys(rounds).sort()).toEqual(
      [
        "fetchTargetFaces",
        "onAccessChanged",
        "onOutdated",
        "settled",
        "start",
        "user",
      ].sort(),
    );
    expect(rounds.user()).toBe(USER);
  });

  it("的の一覧の取得は、的とプリセットの写しの持ち主が取得し、写しを書き換える", async () => {
    // Given
    const { deps, database } = depsOf();
    const faces = [seedTargetFace("A1")];
    database.select.mockResolvedValue({
      data: faces,
      error: null,
      status: 200,
    });
    const rounds = createRounds(deps);

    // When
    const result = await rounds.fetchTargetFaces();

    // Then
    expect(result).toEqual({ status: "ok", data: faces });
    expect(database.select).toHaveBeenCalledWith(
      expect.objectContaining({ table: "target_faces" }),
    );
  });

  it("退会の消去は、端末の記録を消す", async () => {
    // Given
    const { deps } = depsOf();
    const storage = createStorage();
    const rounds = createRounds({ ...deps, storage });
    rounds.start(USER);
    await flush();

    // When
    const results = await storage.eraseUser(USER);

    // Then
    expect(results).toContainEqual(
      expect.objectContaining({ key: "aims-sync", erased: true }),
    );
  });
});

describe("RoundsProvider", () => {
  function wrapperOf(rounds: ReturnType<typeof createRounds>) {
    return ({ children }: { children: ReactNode }) => (
      <IntlTestProvider>
        <RoundsProvider rounds={rounds}>{children}</RoundsProvider>
      </IntlTestProvider>
    );
  }

  it("子孫へ、記録の持ち主と的とプリセットの写しを渡し、写しが無い的の一覧は空にする", async () => {
    // Given
    const { deps } = depsOf();
    const rounds = createRounds(deps);
    rounds.start(USER);
    await flush();

    // When
    const { result } = renderHook(
      () => ({
        user: useRoundRecords().user(),
        reference: useReference(),
        faces: useSavedTargetFaces(),
      }),
      { wrapper: wrapperOf(rounds) },
    );

    // Then
    expect(result.current.user).toBe(USER);
    expect(result.current.reference.targetFaces).toBeDefined();
    expect(result.current.faces).toEqual([]);
  });

  it("カードからラウンドを外れると、生成物の読める範囲が変わった通知を受ける", async () => {
    // Given
    const user = userEvent.setup();
    const { deps, database } = depsOf();
    const rounds = createRounds(deps);
    rounds.start(USER);
    await flush();
    const changed = vi.fn();
    rounds.onAccessChanged(changed);
    function Host() {
      const { requestLeave, dialog } = useRoundCardLeave();
      return (
        <>
          <button type="button" onClick={() => requestLeave({ id: "round-1" })}>
            外れる
          </button>
          {dialog}
        </>
      );
    }
    render(<Host />, { wrapper: wrapperOf(rounds) });
    await user.click(screen.getByRole("button", { name: "外れる" }));

    // When
    await user.click(
      screen.getByRole("button", { name: t("membersLeaveSubmit") }),
    );

    // Then
    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(database.rpc).toHaveBeenCalledWith("leave_round", {
      p_round_id: "round-1",
    });
  });

  it("createRoundsで作っていない値を渡すと、投げる", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps } = depsOf();
    const rounds = { ...createRounds(deps) };

    // When
    const call = () =>
      render(<RoundsProvider rounds={rounds}>{null}</RoundsProvider>);

    // Then
    expect(call).toThrow("createRounds で作った値ではありません。");
  });
});
