// 所有者の操作のテストの組み立て。記録の持ち主は実物(`rounds/ledger`のテストの組み立て)で、データベースの接続、メンバーの照会、サインインを偽物にする。
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { createContentFetcher, type FetchResult, whenOnline } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import type { DbResponse } from "@/server";
import { createFakeConnectivity } from "@/signals/signals-test-helpers";
import type { People } from "@/teams";
import { RoundRecordsProvider } from "../ledger";
import {
  createRecordsHarness,
  fetched,
  flush,
  serverRound,
  USER,
} from "../ledger/round-records-test-helpers";
import type { MembershipDatabase } from "./member-queries";
import { createMembership, type Membership } from "./membership";
import { MembershipProvider } from "./membership-context";

export const ok = (data: unknown): DbResponse => ({
  data,
  error: null,
  status: 200,
});

export const errored = (status: number, code?: string): DbResponse => ({
  data: null,
  error: { code, message: "error" },
  status,
});

// 届いて、効いた応答。
export const APPLIED = ok({ applied: true, reason: null });

// サーバーの関数の名前ごとの応答。無い名前は効いた応答にする。
type Replies = Partial<Record<string, DbResponse>>;

// 記録の持ち主を利用者で始め、読み込みを終えた所有者の操作を組み立てる。
export async function createMembershipHarness(
  options: { replies?: Replies; people?: FetchResult<People> } = {},
) {
  const ledger = createRecordsHarness();
  ledger.records.start(USER);
  await flush();
  const replies: Replies = { ...options.replies };
  const rpc = vi.fn(
    async (name: string, _args: object) => replies[name] ?? APPLIED,
  );
  const people = vi.fn(
    async (): Promise<FetchResult<People>> =>
      options.people ?? { status: "ok", data: { selfId: USER, teams: [] } },
  );
  const content = createContentFetcher({
    sessionReader: createFakeSignedInReader().sessionReader,
    connectivity: ledger.connectivity,
    clock: ledger.clock,
  });
  const membership = createMembership({
    records: ledger.records,
    content,
    database: { rpc } as unknown as MembershipDatabase,
    people,
    connectivity: ledger.connectivity,
  });
  return {
    ...ledger,
    membership,
    rpc,
    people,
    replies,
    // サーバーの関数を呼んだ名前の並び。
    called: () => rpc.mock.calls.map(([name]) => name),
  };
}

// 取得したラウンドを、記録の持ち主に表示できるようにする。所有者は、省くと自分とほかの1人。
export async function openRound(
  harness: Awaited<ReturnType<typeof createMembershipHarness>>,
  owners: string[] = [USER, "user-2"],
) {
  const refreshing = harness.records.refresh("round-server");
  await flush();
  harness.fetch.single.respond(fetched(serverRound({ owners })));
  await refreshing;
  return "round-server";
}

// 所有者の操作の偽物。全ての操作を観測でき、既定では効いた結果を返す。通信の復帰の合図は、`connectivity`で動かす。
export function createFakeMembership() {
  const connectivity = createFakeConnectivity();
  const done = {
    write: { status: "ok" as const, data: { applied: true as const } },
    refresh: "ok" as const,
  };
  const membership = {
    load: vi.fn<Membership["load"]>(async () => ({
      status: "ok",
      data: { people: { selfId: USER, teams: [] }, cancellableIds: [] },
    })),
    addOwner: vi.fn<Membership["addOwner"]>(async () => done),
    cancelAddition: vi.fn<Membership["cancelAddition"]>(async () => done),
    setNumber: vi.fn<Membership["setNumber"]>(async () => done),
    leave: vi.fn<Membership["leave"]>(async (_roundId, onLeft) => {
      onLeft();
      return { ...done, refresh: null };
    }),
    onAccessChanged: vi.fn<Membership["onAccessChanged"]>(() => () => {}),
    whenOnline: (listener: () => void) => whenOnline(connectivity, listener),
  } satisfies Membership;
  return { ...membership, connectivity };
}

// 文言、記録の持ち主(実物。利用者は`USER`)、所有者の操作の文脈の中で描く。
export async function renderWithMembership(
  ui: ReactNode,
  membership: Membership,
) {
  const ledger = createRecordsHarness();
  ledger.records.start(USER);
  await flush();
  const tree = (node: ReactNode) => (
    <IntlTestProvider>
      <RoundRecordsProvider records={ledger.records}>
        <MembershipProvider membership={membership}>{node}</MembershipProvider>
      </RoundRecordsProvider>
    </IntlTestProvider>
  );
  const rendered = render(tree(ui));
  return {
    ...rendered,
    // 同じ文脈のまま、描くものを替える。
    rerenderWith: (next: ReactNode) => rendered.rerender(tree(next)),
  };
}
