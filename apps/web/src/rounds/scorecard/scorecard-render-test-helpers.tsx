// 詳細の画面を、記録の持ち主(実物)・的とプリセット(偽物)・所有者の操作(偽物)の文脈の中で描く。
// 経路は`window.location`で決め、テストのファイルは`next/navigation`の`usePathname`を`window.location.pathname`へ差し替える。
import { act, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { type FetchResult, whenOnlineOf } from "@/action";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { InvitationProvider } from "@/invitation";
import { createFakeBrowserInvitation } from "@/invitation/browser-invitation-test-helpers";
import { ProfileProvider } from "@/profile";
import { createProfileRig } from "@/profile/profile-test-helpers";
import { AppLinkTestProvider } from "@/shell/app-link-test-helpers";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import { RoundRecordsProvider } from "../ledger";
import {
  createRecordsHarness,
  startRecords,
} from "../ledger/round-records-test-helpers";
import { MembershipProvider } from "../membership";
import { createFakeMembership } from "../membership/membership-test-helpers";
import {
  type PresetToSave,
  type Reference,
  ReferenceProvider,
} from "../reference";
import type { TargetFaceOption } from "../rules";
import { prepareRound } from "./opening";
import { RoundDetailScreen } from "./round-detail-screen";
import { roundIdOfPath } from "./round-path";
import { ScorecardProvider } from "./scorecard-context";

// 作成したラウンドのID(作成は1番目が変更、2番目がラウンド)。経路の読み取りが実物のままUUIDの形だけを読むため、払い出すIDをUUIDの形にする。
export const CREATED_ROUND_ID = "00000000-0000-4000-8000-000000000002";
export const SERVER_ROUND_ID = "11111111-1111-4111-8111-111111111111";

export function roundPathOf(roundId: string, search = ""): string {
  return `/rounds/${roundId}${search}`;
}

// 的とプリセットの偽物。的の一覧の写しと取得は、記録の持ち主の偽の的の一覧と同じものを使う。
function createFakeReference(
  faces: ReturnType<typeof createRecordsHarness>["faces"],
) {
  const savePreset = vi.fn(
    async (_preset: PresetToSave): Promise<FetchResult<null>> => ({
      status: "ok",
      data: null,
    }),
  );
  const reference = {
    targetFaces: { ...faces.source, fetch: faces.fetch },
    presets: {
      saved: () => null,
      fetch: vi.fn(),
      watch: () => () => {},
    },
    savePreset,
    deletePreset: vi.fn(),
  } as unknown as Reference;
  return { reference, savePreset };
}

export async function renderScorecard(
  options: {
    path?: string;
    faces?: TargetFaceOption[] | null;
    offline?: boolean;
    // 描く前に、記録の持ち主へラウンドを入れる。
    prepare?: (ledger: ReturnType<typeof createRecordsHarness>) => unknown;
  } = {},
) {
  const ledger = createRecordsHarness({
    faces: options.faces,
    offline: options.offline,
    uuidShapedIds: true,
  });
  await startRecords(ledger.records);
  await options.prepare?.(ledger);
  window.history.replaceState(
    null,
    "",
    options.path ?? roundPathOf(CREATED_ROUND_ID),
  );
  const { reference, savePreset } = createFakeReference(ledger.faces);
  const membership = createFakeMembership();
  const navigation = createFakePageNavigation();
  const { profile } = createProfileRig();
  const { invitation, navigation: invitationNavigation } =
    createFakeBrowserInvitation();
  const deps = {
    navigation: navigation.pageNavigation,
    whenOnline: whenOnlineOf(ledger.connectivity),
  };
  // 今の経路のラウンドを開く準備を、画面の移動と同じく、画面を描く前に始める。
  let preparedId: string | null = null;
  const prepareHere = () => {
    const roundId = roundIdOfPath(window.location.pathname);
    if (roundId === preparedId) return;
    preparedId = roundId;
    navigation.prepare(
      roundId === null
        ? null
        : prepareRound(roundId, {
            records: ledger.records,
            fetchTargetFaces: reference.targetFaces.fetch,
          }),
    );
  };
  const tree = () => (
    <IntlTestProvider>
      <AppLinkTestProvider>
        <RoundRecordsProvider records={ledger.records}>
          <ReferenceProvider reference={reference}>
            <MembershipProvider membership={membership}>
              <ProfileProvider profile={profile}>
                <InvitationProvider
                  invitation={invitation}
                  navigation={invitationNavigation}
                >
                  <ScorecardProvider deps={deps}>
                    <RoundDetailScreen />
                  </ScorecardProvider>
                </InvitationProvider>
              </ProfileProvider>
            </MembershipProvider>
          </ReferenceProvider>
        </RoundRecordsProvider>
      </AppLinkTestProvider>
    </IntlTestProvider>
  );
  const user = userEvent.setup();
  prepareHere();
  const rendered = render(tree());
  return {
    ...rendered,
    ledger,
    records: ledger.records,
    navigation,
    membership,
    savePreset,
    user,
    // 経路を変えて描き直す(詳細から別の詳細へ移る)。
    navigate(path: string) {
      window.history.replaceState(null, "", path);
      prepareHere();
      rendered.rerender(tree());
    },
  };
}

// 作成したラウンド(距離が1つ、6射×6エンド)。所有者は自分だけ。
export function createRound(
  ledger: ReturnType<typeof createRecordsHarness>,
): string {
  const { roundId } = ledger.records.create({
    preset: null,
    roundDate: "2026-12-10",
  });
  ledger.records.addDistance(roundId);
  return roundId;
}

// ヘッダーの幅を差し替える。常に出す操作の幅を100pxとし、その後に`rest`pxが残る。返す関数で、残る幅を変えて知らせる。差し替えは、使う側が`vi.unstubAllGlobals`と`vi.restoreAllMocks`で戻す。
export function fakeHeaderWidth(rest: number) {
  let current = rest;
  const observers: ((
    entries: { contentRect: { width: number; height: number } }[],
  ) => void)[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: (typeof observers)[number]) {}
      observe() {
        observers.push(this.callback);
      }
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(
    () => 100 + current,
  );
  return (next = current) => {
    current = next;
    act(() => {
      for (const notify of observers)
        notify([{ contentRect: { width: 0, height: 0 } }]);
    });
  };
}
