// 履歴の画面の、テストの準備。ラウンドの能力は本物の生成物(偽の接続と、テスト用のIndexedDB)を使い、履歴の手続きも本物を使う。
// 一覧の取得の結果は、テストが手続きの関数(`loadPage`)を差し替えて決める(`acceptedAt`は差し替えた結果にも実物と同じく付く)。所属するチームの一覧は、チームの能力の本物の生成物(偽の接続)が持ち、テストが`teamsRig`で読ませる。
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { ProfileProvider } from "@/profile";
import {
  createRounds,
  type RoundsDeps,
  RoundsProvider,
  type TargetFaceOption,
} from "@/rounds";
import { resetIndexedDb } from "@/rounds/ledger/record-storage-test-helpers";
import { USER } from "@/rounds/ledger/round-records-test-helpers";
import type { DbResponse } from "@/server";
import { AppLinkTestProvider } from "@/shell/app-link-test-helpers";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import {
  createFakeConnectivity,
  createFakeUniqueIds,
  createFakeVisibility,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createStorage } from "@/storage";
import { TeamsProvider } from "@/teams";
import { createTeamsRig, type FakeTeam } from "@/teams/teams-test-helpers";
import { HistoryProvider, HistoryScreen } from ".";
import { createHistory } from "./history";
import { fakeLoadPage, historyDepsOf } from "./history-test-helpers";
import { fakeSearchParams } from "./search-params-test-helpers";

type Callback = (
  entries: Pick<IntersectionObserverEntry, "isIntersecting">[],
) => void;

type FakeObserverRecord = {
  readonly callback: Callback;
  readonly init: IntersectionObserverInit | undefined;
  readonly targets: Set<Element>;
};

// jsdomには交差の判定が無いため、テストが交差を起こす偽物に差し替える。
export function installFakeIntersectionObserver() {
  const live = new Set<FakeObserverRecord>();
  let near = false;

  class FakeIntersectionObserver {
    private readonly record: FakeObserverRecord;
    constructor(callback: Callback, init?: IntersectionObserverInit) {
      this.record = { callback, init, targets: new Set() };
      live.add(this.record);
    }
    observe(target: Element) {
      this.record.targets.add(target);
      if (near) this.record.callback([{ isIntersecting: true }]);
    }
    disconnect() {
      live.delete(this.record);
    }
  }
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);

  return {
    // 生きている観測の全てに、対象が交差したと通知する。呼び手は`act`で包む。
    intersect() {
      for (const record of [...live]) {
        record.callback([{ isIntersecting: true }]);
      }
    },
    // 以降に作られる観測は、観測を始めた時点で交差していると通知する(監視を作り直した最初の通知)。
    setNear(next: boolean) {
      near = next;
    },
    observers: () => [...live],
  };
}

const FAILED: DbResponse = { data: null, error: { message: "x" }, status: 500 };
const APPLIED: DbResponse = {
  data: { applied: true, reason: null },
  error: null,
  status: 200,
};

// ラウンドの能力の生成物。接続は、関数の呼び出しが効き(外れる、削除の送信)、問い合わせは失敗する(的の一覧は`faces`を返す)。
export function roundsOf(faces: TargetFaceOption[] = []) {
  const connectivity = createFakeConnectivity();
  const clock = createManualClock();
  const { sessionReader } = createFakeSignedInReader();
  const database = {
    select: vi.fn(async (query: { table: string }) =>
      query.table === "target_faces"
        ? { data: faces, error: null, status: 200 }
        : FAILED,
    ),
    selectRpc: vi.fn(async () => FAILED),
    update: vi.fn(async () => FAILED),
    delete: vi.fn(async () => FAILED),
    rpc: vi.fn(async (): Promise<DbResponse> => APPLIED),
  };
  const deps: RoundsDeps = {
    storage: createStorage(),
    identity: { read: () => USER },
    content: createContentFetcher({ sessionReader, connectivity, clock }),
    database: database as unknown as RoundsDeps["database"],
    sessionReader,
    connectivity,
    visibility: createFakeVisibility(),
    clock,
    ids: createFakeUniqueIds().ids,
    pageNavigation: createFakePageNavigation().pageNavigation,
  };
  return { rounds: createRounds(deps), database };
}

type ScreenOptions = Pick<
  NonNullable<Parameters<typeof historyDepsOf>[0]>,
  "rpc" | "offline" | "now" | "utcOffsetMinutes"
> & {
  // 端末に写し、取得で返す的の一覧(条件の的の選択、CSVの的)。
  faces?: TargetFaceOption[];
  // 所属するチーム。一覧は、`teamsRig.teams.list.refresh()`で読む。
  teams?: FakeTeam[];
  // 変更の受け付けの数を、ラウンドの生成物でなく偽物にする(`accept()`で、好きな時点に起こせる)。
  fakeAccepted?: boolean;
};

// 本物のラウンドの生成物を始め(端末の記録は空)、本物の履歴の手続きを作る。画面のURLの書き直しは、URLの検索部を替える。
export async function setupScreen(options: ScreenOptions = {}) {
  resetIndexedDb();
  const { rounds, database: roundsDatabase } = roundsOf(options.faces);
  rounds.start(USER);
  // 写しの的は、生成物の取得で端末へ書く。
  if (options.faces) await rounds.fetchTargetFaces();
  const { faces: _faces, teams, fakeAccepted, ...historyOptions } = options;
  const teamsRig = createTeamsRig({ teams });
  const rig = historyDepsOf(historyOptions);
  rig.navigation.rewrite.mockImplementation((path: string) => {
    fakeSearchParams.set(new URL(path, "http://localhost").search);
  });
  const accepted = fakeAccepted ? rig.deps.rounds.accepted : rounds.accepted;
  const history = createHistory({
    ...rig.deps,
    rounds: { accepted, fetchTargetFaces: rounds.fetchTargetFaces },
  });
  const loadPage = fakeLoadPage(history, () => accepted.count());
  const wrapper = ({ children }: { children: ReactNode }) => (
    <IntlTestProvider>
      <AppLinkTestProvider>
        <RoundsProvider rounds={rounds}>
          <ProfileProvider profile={teamsRig.profile}>
            <TeamsProvider
              teams={teamsRig.teams}
              navigation={teamsRig.navigation.pageNavigation}
            >
              <HistoryProvider history={history}>{children}</HistoryProvider>
            </TeamsProvider>
          </ProfileProvider>
        </RoundsProvider>
      </AppLinkTestProvider>
    </IntlTestProvider>
  );
  return {
    ...rig,
    rounds,
    roundsDatabase,
    history,
    loadPage,
    teamsRig,
    wrapper,
    renderScreen: () => render(<HistoryScreen />, { wrapper }),
  };
}
