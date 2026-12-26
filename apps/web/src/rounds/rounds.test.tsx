import { render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { DbResponse } from "@/server";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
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
import { serverRound, USER } from "./ledger/round-records-test-helpers";
import { useReference } from "./reference";
import { storeTargetFaceCopy } from "./reference/reference-test-helpers";
import { startLocalRound } from "./rounds-test-helpers";
import {
  seedTargetFace,
  seedTargetFaces,
} from "./rules/target-face-test-helpers";

const t = translatorFor("rounds");

const FAILED: DbResponse = { data: null, error: { message: "x" }, status: 500 };
const APPLIED: DbResponse = {
  data: { applied: true, reason: null },
  error: null,
  status: 200,
};

// 入口が渡す依存の形。土台は偽物で、データベースは関数の呼び出しだけが効き、問い合わせは失敗する。
// signedInAs: 取得に使うサインインの利用者。
function depsOf(signedInAs = USER) {
  const connectivity = createFakeConnectivity();
  const clock = createManualClock();
  const database = {
    select: vi.fn(
      async (_query: { table: string }): Promise<DbResponse> => FAILED,
    ),
    selectRpc: vi.fn(async () => FAILED),
    update: vi.fn(async () => FAILED),
    delete: vi.fn(async () => FAILED),
    rpc: vi.fn(
      async (_name: string, _args: object): Promise<DbResponse> => APPLIED,
    ),
  };
  const deps: RoundsDeps = {
    storage: createStorage(),
    identity: { read: () => USER },
    content: createContentFetcher({
      sessionReader: createFakeSignedInReader([
        { status: "authenticated", userId: signedInAs },
      ]).sessionReader,
      connectivity,
      clock,
    }),
    database: database as unknown as RoundsDeps["database"],
    sessionReader: createFakeSignedInReader().sessionReader,
    connectivity,
    visibility: createFakeVisibility(),
    clock,
    ids: createFakeUniqueIds({ uuidShaped: true }).ids,
    pageNavigation: createFakePageNavigation().pageNavigation,
  };
  return { deps, database };
}

beforeEach(async () => {
  await resetIndexedDb();
  localStorage.clear();
});

describe("createRounds", () => {
  it("生成は通信しない", () => {
    // Given
    const { deps, database } = depsOf();
    const storage = createStorage();

    // When
    createRounds({ ...deps, storage });

    // Then
    expect(
      Object.values(database).every((fn) => fn.mock.calls.length === 0),
    ).toBe(true);
  });

  it("開始した利用者を、端末の記録の利用者として持つ", async () => {
    // Given
    const { deps } = depsOf();
    const rounds = createRounds(deps);

    // When
    rounds.start(USER);
    await rounds.settled();

    // Then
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
});

describe("画面を移る前の準備", () => {
  const ServerRoundId = "11111111-1111-4111-8111-111111111111";
  const okResponse = (data: unknown): DbResponse => ({
    data,
    error: null,
    status: 200,
  });
  const at = (path: string) => new URL(path, "https://aims.test");

  // 利用者を始めたラウンドの生成物。表ごとの問い合わせの応答を渡す。
  async function started(
    tables: Partial<Record<string, () => Promise<DbResponse>>> = {},
    signedInAs = USER,
  ) {
    const { deps, database } = depsOf(signedInAs);
    database.select.mockImplementation(
      async ({ table }) => (await tables[table]?.()) ?? FAILED,
    );
    const rounds = createRounds(deps);
    rounds.start(USER);
    // 端末の記録を読み終えると、一括の取得が始まる。
    await waitFor(() => expect(database.selectRpc).toHaveBeenCalled());
    const requestsOf = (table: string) =>
      database.select.mock.calls.filter(([query]) => query.table === table)
        .length;
    return { rounds, database, requestsOf };
  }

  // 準備の結果が届いたことを観測する。
  function arrivalOf(rounds: ReturnType<typeof createRounds>, path: string) {
    const arrived = vi.fn();
    void Promise.resolve(rounds.prepare(at(path))?.result).then(arrived);
    return arrived;
  }

  it("端末の記録で表示できるラウンドは、待たずに結果を返す", async () => {
    // Given
    storeTargetFaceCopy(USER, seedTargetFaces());
    const { rounds } = await started();
    const roundId = startLocalRound(rounds, "2026-12-10");

    // When
    const preparation = rounds.prepare(at(`/rounds/${roundId}`));

    // Then
    expect(preparation?.result).toBeDefined();
    expect(preparation?.result).not.toBeInstanceOf(Promise);
  });

  it("端末に無いラウンドは、取得が届くまで待つ", async () => {
    // Given
    storeTargetFaceCopy(USER, seedTargetFaces());
    const reply = Promise.withResolvers<DbResponse>();
    const { rounds, requestsOf } = await started({
      rounds: () => reply.promise,
    });
    const arrived = arrivalOf(rounds, `/rounds/${ServerRoundId}`);
    await waitFor(() => expect(requestsOf("rounds")).toBe(1));
    expect(arrived).not.toHaveBeenCalled();

    // When
    reply.resolve(okResponse(serverRound({ id: ServerRoundId })));

    // Then
    await waitFor(() => expect(arrived).toHaveBeenCalledOnce());
  });

  it("ラウンドも的も端末に無ければ、ラウンドが届いた後、的の取得が届くまで待つ", async () => {
    // Given
    const faces = Promise.withResolvers<DbResponse>();
    const round = Promise.withResolvers<DbResponse>();
    const { rounds, requestsOf } = await started({
      rounds: () => round.promise,
      target_faces: () => faces.promise,
    });
    const arrived = arrivalOf(rounds, `/rounds/${ServerRoundId}`);
    await waitFor(() => expect(requestsOf("rounds")).toBe(1));
    const before = requestsOf("target_faces");
    round.resolve(okResponse(serverRound({ id: ServerRoundId })));
    await waitFor(() =>
      expect(requestsOf("target_faces")).toBeGreaterThan(before),
    );
    expect(arrived).not.toHaveBeenCalled();

    // When
    faces.resolve(okResponse(seedTargetFaces()));

    // Then
    await waitFor(() => expect(arrived).toHaveBeenCalledOnce());
  });

  it("サインインの利用者が端末の記録の利用者と違っても、取得が届くと準備を終える", async () => {
    // Given
    storeTargetFaceCopy(USER, seedTargetFaces());
    const { rounds } = await started(
      {
        rounds: async () => okResponse(serverRound({ id: ServerRoundId })),
      },
      "user-2",
    );

    // When
    const arrived = arrivalOf(rounds, `/rounds/${ServerRoundId}`);

    // Then
    await waitFor(() => expect(arrived).toHaveBeenCalledOnce());
  });

  it("参加の画面は、URLのコードの照会の結果を待つ", async () => {
    // Given
    const { rounds, database } = await started();
    database.rpc.mockResolvedValue(
      okResponse([
        { name: "秋の記録会", date: "2026-10-01", owner_names: ["佐藤"] },
      ]),
    );

    // When
    const result = await rounds.prepare(at("/rounds/join?invite=ABCD0111EFGH"))
      ?.result;

    // Then
    expect(result).toMatchObject({
      status: "ok",
      data: { matched: true, value: { name: "秋の記録会" } },
    });
    expect(database.rpc).toHaveBeenCalledExactlyOnceWith(
      "lookup_round_invite",
      { p_invite_code: "ABCD0111EFGH" },
    );
  });

  it.each([
    ["開始の画面", "/rounds/new"],
    ["IDが読めない詳細", "/rounds/_"],
  ])("%sは、準備が要らない", async (_name, path) => {
    // Given
    const { rounds } = await started();

    // When
    const preparation = rounds.prepare(at(path));

    // Then
    expect(preparation).toBeNull();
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

  it("記録を作って送信が成功すると、受け付けの数が1になり、購読者へ1回知らせる", async () => {
    // Given
    const { deps, database } = depsOf();
    const rounds = createRounds(deps);
    rounds.start(USER);
    const listener = vi.fn();
    rounds.accepted.watch(listener);

    // When
    startLocalRound(rounds, "2026-12-10");

    // Then
    await waitFor(() => expect(listener).toHaveBeenCalledOnce());
    expect(rounds.accepted.count()).toBe(1);
    expect(database.rpc).toHaveBeenCalledExactlyOnceWith(
      "create_round",
      expect.anything(),
    );
  });

  it("カードからラウンドを外れると、受け付けの数が1になり、購読者へ1回知らせる", async () => {
    // Given
    const user = userEvent.setup();
    const { deps, database } = depsOf();
    // 分離の成功の応答は、新しいラウンドのID。
    database.rpc.mockResolvedValue({ ...APPLIED, data: "round-new" });
    const rounds = createRounds(deps);
    rounds.start(USER);
    const listener = vi.fn();
    rounds.accepted.watch(listener);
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
    await waitFor(() => expect(listener).toHaveBeenCalledOnce());
    expect(rounds.accepted.count()).toBe(1);
    expect(database.rpc).toHaveBeenCalledWith("split_round", {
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
