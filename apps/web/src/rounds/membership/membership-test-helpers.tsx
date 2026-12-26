// 所有者の操作のテストの組み立て。記録の持ち主は実物(`rounds/ledger`のテストの組み立て)で、データベースの接続、サインインを偽物にする。画面の描画は、ユーザー名の手続きの偽の境界と、招待リンクの受け渡し、画面の移動の偽物を添える。
import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { createContentFetcher, whenOnlineOf } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { InvitationProvider } from "@/invitation";
import { createFakeBrowserInvitation } from "@/invitation/browser-invitation-test-helpers";
import { ProfileProvider } from "@/profile";
import { createProfileRig } from "@/profile/profile-test-helpers";
import type { DbResponse } from "@/server";
import { AppLinkProvider } from "@/shell";
import { createFakeConnectivity } from "@/signals/signals-test-helpers";
import { RoundRecordsProvider } from "../ledger";
import {
  createRecordsHarness,
  fetched,
  serverRound,
  startRecords,
  USER,
} from "../ledger/round-records-test-helpers";
import type { MembershipDatabase } from "./member-queries";
import {
  createMembership,
  type Membership,
  prepareRoundJoin,
} from "./membership";
import { MembershipProvider } from "./membership-context";

export const ok = (data: unknown): DbResponse => ({
  data,
  error: null,
  status: 200,
});

export const errored = (
  status: number,
  code?: string,
  message = "error",
): DbResponse => ({
  data: null,
  error: { code, message },
  status,
});

// 届いて、効いた応答。
const APPLIED = ok({ applied: true, reason: null });

// サーバーの関数の名前ごとの応答。無い名前は効いた応答にする。
type Replies = Partial<Record<string, DbResponse>>;

// 記録の持ち主を利用者で始め、読み込みを終えた所有者の操作を組み立てる。
export async function createMembershipHarness(
  options: { replies?: Replies } = {},
) {
  const ledger = createRecordsHarness();
  await startRecords(ledger.records);
  // 分離の成功の応答は、新しいラウンドのID。
  const replies: Replies = {
    split_round: ok("round-new"),
    ...options.replies,
  };
  const rpc = vi.fn(
    async (name: string, _args: object) => replies[name] ?? APPLIED,
  );
  const content = createContentFetcher({
    sessionReader: createFakeSignedInReader().sessionReader,
    connectivity: ledger.connectivity,
    clock: ledger.clock,
  });
  // 所有者の操作の受け付けの知らせ(記録の送信の知らせとは別に数える)。
  const onAccepted = vi.fn<() => void>();
  const membership = createMembership({
    records: ledger.records,
    content,
    database: { rpc } as unknown as MembershipDatabase,
    connectivity: ledger.connectivity,
    onAccepted,
  });
  return {
    ...ledger,
    onAccepted,
    membership,
    rpc,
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
  await harness.fetch.single.requested();
  harness.fetch.single.respond(fetched(serverRound({ owners })));
  await refreshing;
  return "round-server";
}

// 所有者の操作の偽物。全ての操作を観測でき、既定では効いた結果を返す。通信の復帰の合図は、`connectivity`で動かす。
export function createFakeMembership() {
  const connectivity = createFakeConnectivity();
  const done = { status: "ok" as const, data: { applied: true as const } };
  const membership = {
    load: vi.fn<Membership["load"]>(),
    issueCode: vi.fn<Membership["issueCode"]>(async () => ({
      status: "ok",
      data: { code: "0123456789AB", expiresAt: "2099-12-13T02:00:00.000Z" },
    })),
    deleteCode: vi.fn<Membership["deleteCode"]>(async () => ({
      status: "ok",
      data: null,
    })),
    lookupInvite: vi.fn<Membership["lookupInvite"]>(async () => ({
      status: "ok",
      data: {
        matched: true,
        value: { name: "秋の記録会", date: "2026-10-01", ownerNames: ["佐藤"] },
      },
    })),
    join: vi.fn<Membership["join"]>(async () => ({
      status: "ok",
      data: { matched: true, value: "round-1" },
    })),
    setNumber: vi.fn<Membership["setNumber"]>(async () => done),
    leave: vi.fn<Membership["leave"]>(async (_roundId, keep, onLeft) => {
      await onLeft(keep ? "round-new" : null);
      return done;
    }),
    whenOnline: whenOnlineOf(connectivity),
  } satisfies Membership;
  return { ...membership, connectivity };
}

// inviteCode: 参加の画面を描くとき、描く前に照会する招待コード。
// 文言、記録の持ち主(実物。利用者は`USER`)、所有者の操作の文脈の中で描く。
export async function renderWithMembership(
  ui: ReactNode,
  membership: Membership,
  profileRig = createProfileRig(),
  inviteCode?: string,
) {
  const ledger = createRecordsHarness();
  await startRecords(ledger.records);
  const browser = createFakeBrowserInvitation();
  if (inviteCode !== undefined)
    browser.page.prepare(prepareRoundJoin(inviteCode, membership));
  // アプリの中のリンクと、参加の画面などの移動を受ける。
  const follow = vi.fn<(path: string) => void>();
  const tree = (node: ReactNode) => (
    <IntlTestProvider>
      <AppLinkProvider follow={follow}>
        <ProfileProvider profile={profileRig.profile}>
          <InvitationProvider
            invitation={browser.invitation}
            navigation={browser.navigation}
          >
            <RoundRecordsProvider records={ledger.records}>
              <MembershipProvider membership={membership}>
                {node}
              </MembershipProvider>
            </RoundRecordsProvider>
          </InvitationProvider>
        </ProfileProvider>
      </AppLinkProvider>
    </IntlTestProvider>
  );
  const rendered = render(tree(ui));
  await act(async () => {});
  return {
    ...rendered,
    profileRig,
    browser,
    follow,
    // 同じ文脈のまま、描くものを替える。
    rerenderWith: (next: ReactNode) => rendered.rerender(tree(next)),
  };
}
