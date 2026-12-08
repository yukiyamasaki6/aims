"use client";

import { NextIntlClientProvider } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { AppLinkProvider } from "@/components/app-link";
import { notices } from "@/content/notice/notices";
import { createChangeEmail } from "@/features/auth/application/change-email";
import { createDeleteAccount } from "@/features/auth/application/delete-account";
import { createLinkGoogle } from "@/features/auth/application/link-google";
import { createLocalIdentity } from "@/features/auth/application/local-identity";
import { createLocalRecordsEraser } from "@/features/auth/application/local-records-eraser";
import { createSession } from "@/features/auth/application/session";
import { createBrowserAccountSummaryStore } from "@/features/auth/infrastructure/browser-account-summary-store";
import { createBrowserIdentityStore } from "@/features/auth/infrastructure/browser-identity-store";
import { createBrowserPageLoad } from "@/features/auth/infrastructure/browser-page-load";
import {
  type AccountDeletionDbSchema,
  createSupabaseAccountDeletion,
} from "@/features/auth/infrastructure/supabase-account-deletion";
import { createSupabaseAuth } from "@/features/auth/infrastructure/supabase-auth";
import {
  createSupabaseEmailIdentity,
  type EmailIdentityDbSchema,
} from "@/features/auth/infrastructure/supabase-email-identity";
import {
  type AccountProcedures,
  AccountProceduresProvider,
} from "@/features/auth/ui/account-procedures-context";
import { SessionProvider } from "@/features/auth/ui/session-context";
import { createBrowserClosedNoticeStore } from "@/features/notice/infrastructure/browser-closed-notice-store";
import { NoticeBanner } from "@/features/notice/ui/notice-banner";
import { createUpdateActivation } from "@/features/offline-pwa/application/update-activation";
import { createBrowserServiceWorker } from "@/features/offline-pwa/infrastructure/browser-service-worker";
import { SwUpdateActivator } from "@/features/offline-pwa/ui/sw-update-activator";
import { createRoundSync } from "@/features/round-sync/application/round-sync";
import { createSyncTriggers } from "@/features/round-sync/application/sync-triggers";
import { createBrowserVisibility } from "@/features/round-sync/infrastructure/browser-visibility";
import { createContentFetcher } from "@/features/rounds/application/content-fetcher";
import { createHistoryPagesMemory } from "@/features/rounds/application/history-pages-memory";
import { createOpSender } from "@/features/rounds/application/op-sender";
import { createOperationSending } from "@/features/rounds/application/operation-sending";
import { createPresetDeletion } from "@/features/rounds/application/preset-deletion";
import { createPresetSaving } from "@/features/rounds/application/preset-saving";
import { createRoundBaseRefreshing } from "@/features/rounds/application/round-base-refreshing";
import { createRoundDeletion } from "@/features/rounds/application/round-deletion";
import { createRoundEditing } from "@/features/rounds/application/round-editing";
import { createRoundExport } from "@/features/rounds/application/round-export";
import { createRoundFetching } from "@/features/rounds/application/round-fetching";
import { createRoundLeaving } from "@/features/rounds/application/round-leaving";
import { createRoundMemberCommands } from "@/features/rounds/application/round-member-commands";
import { createRoundRecordControl } from "@/features/rounds/application/round-record-control";
import { createRoundRecordHub } from "@/features/rounds/application/round-record-hub";
import { createRoundRefreshControl } from "@/features/rounds/application/round-refresh-control";
import { createRoundStart } from "@/features/rounds/application/round-start";
import { createRoundWindow } from "@/features/rounds/application/round-window";
import { createRoundsListStore } from "@/features/rounds/application/rounds-list-store";
import { whenOnline } from "@/features/rounds/application/when-online";
import { SHORT_WAIT_MS } from "@/features/rounds/domain/fetch-wait";
import type { RoundBaseRecord } from "@/features/rounds/domain/round-base";
import { roundStreamRules } from "@/features/rounds/domain/round-retention";
import type { SyncOperation } from "@/features/rounds/domain/sync-events";
import {
  createBrowserHistoryViewMemory,
  eraseHistoryViewMemory,
} from "@/features/rounds/infrastructure/browser-history-view-memory";
import { createBrowserUniqueIds } from "@/features/rounds/infrastructure/browser-unique-ids";
import { createPresetCommands } from "@/features/rounds/infrastructure/preset-commands";
import {
  createReferenceSnapshots,
  eraseReferenceSnapshots,
} from "@/features/rounds/infrastructure/reference-snapshot";
import { createRoundMemberGateway } from "@/features/rounds/infrastructure/round-member-gateway";
import { createRoundOpTransport } from "@/features/rounds/infrastructure/round-op-transport";
import { createRoundQueries } from "@/features/rounds/infrastructure/round-queries";
import type { RoundsDbSchema } from "@/features/rounds/infrastructure/rounds-db-schema";
import {
  RoundProceduresProvider,
  RoundsListStoreProvider,
  RoundWindowProvider,
} from "@/features/rounds/ui/rounds-context";
import { createTeamCommands } from "@/features/teams/application/team-commands";
import {
  createSupabaseTeamGateway,
  type TeamsDbSchema,
} from "@/features/teams/infrastructure/supabase-team-gateway";
import { TeamCommandsProvider } from "@/features/teams/ui/teams-context";
import { useAppHeight } from "@/hooks/use-app-height";
import { intlConfig } from "@/i18n/messages";
import { createBrowserClock } from "@/lib/clock/infrastructure/browser-clock";
import { createBrowserConnectivity } from "@/lib/connectivity/infrastructure/browser-connectivity";
import { createIndexedDbOpLogStore } from "@/lib/local-op-log/infrastructure/indexeddb-op-log-store";
import { createBrowserPageNavigation } from "@/lib/page-navigation/infrastructure/browser-page-navigation";
import { createClient } from "@/lib/supabase/infrastructure/client";
import { createSupabaseDatabase } from "@/lib/supabase/infrastructure/database";
import { SW_PATH } from "@/routes";

// 入力(認証、識別情報の保存、接続、時計、データベース、遷移)。実行環境の大域の名前に触る実装は、開始の後に初めて触る(事前描画でも生成できる)。
function composeInputs() {
  const authenticator = createSupabaseAuth(createClient);
  const identityStore = createBrowserIdentityStore();
  const accountSummaries = createBrowserAccountSummaryStore(identityStore);
  return {
    authenticator,
    identityStore,
    accountSummaries,
    localIdentity: createLocalIdentity({
      changes: authenticator,
      writer: identityStore,
      summaries: accountSummaries,
    }),
    sessionReader: authenticator,
    connectivity: createBrowserConnectivity(),
    clock: createBrowserClock(),
    database: createSupabaseDatabase<RoundsDbSchema>(createClient),
    pageNavigation: createBrowserPageNavigation(),
  };
}

type Inputs = ReturnType<typeof composeInputs>;

// 記録と取得(記録のハブ、取得、送信、記録の制御、窓口、取り直しの制御)。
function composeRecords(inputs: Inputs) {
  const { identityStore, sessionReader, connectivity, clock, database } =
    inputs;
  const store = createIndexedDbOpLogStore<SyncOperation, RoundBaseRecord>(
    roundStreamRules,
  );
  const hub = createRoundRecordHub({ store });
  const ids = createBrowserUniqueIds();
  const editing = createRoundEditing({ hub, ids });
  const snapshots = createReferenceSnapshots(identityStore);
  const content = createContentFetcher({ sessionReader, connectivity, clock });
  const fetching = createRoundFetching({
    content,
    queries: createRoundQueries(database),
    snapshots,
    clock,
  });
  const sender = createOpSender({
    hub,
    sending: createOperationSending({
      hub,
      transport: createRoundOpTransport(database),
    }),
    sessionReader,
    clock,
    connectivity,
  });
  const control = createRoundRecordControl({ hub, sender });
  const refreshing = createRoundBaseRefreshing({ hub, fetching });
  const roundWindow = createRoundWindow({
    hub,
    fetching,
    refresh: refreshing,
    editing,
    clock,
    connectivity,
  });
  const refresh = createRoundRefreshControl({
    hub,
    roundWindow,
    refresh: refreshing,
  });
  return {
    store,
    hub,
    ids,
    roundWindow,
    snapshots,
    content,
    fetching,
    refreshing,
    control,
    refresh,
  };
}

type Records = ReturnType<typeof composeRecords>;

// 所有者の追加、射手の番号の変更、ラウンドから抜ける手続き。
function composeMembers(
  inputs: Inputs,
  records: Records,
  historyPagesMemory: ReturnType<typeof createHistoryPagesMemory>,
) {
  return createRoundMemberCommands({
    content: records.content,
    gateway: createRoundMemberGateway(inputs.database),
    fetching: records.fetching,
    refreshing: records.refreshing,
    pageNavigation: inputs.pageNavigation,
    historyPagesMemory,
    hub: records.hub,
  });
}

// 窓口(手続きと、一覧、詳細の窓口)。
function composeStores(inputs: Inputs, records: Records) {
  const {
    identityStore,
    sessionReader,
    connectivity,
    clock,
    database,
    pageNavigation,
  } = inputs;
  const { hub, ids, snapshots, fetching } = records;
  const commands = createPresetCommands(database);
  const historyPagesMemory = createHistoryPagesMemory();
  const deletion = createRoundDeletion({ hub, ids });
  const leaving = createRoundLeaving({ hub, ids, pageNavigation, deletion });
  const presetSaving = createPresetSaving({
    sessionReader,
    commands,
    fetching,
    clock,
  });
  return {
    procedures: {
      leaving,
      deletion,
      roundStart: createRoundStart({
        hub,
        sessionReader,
        ids,
        clock,
        pageNavigation,
      }),
      roundExport: createRoundExport({ fetching }),
      members: composeMembers(inputs, records, historyPagesMemory),
      presetSaving,
      presetDeletion: createPresetDeletion({
        sessionReader,
        commands,
        snapshots,
        clock,
      }),
      fetching,
      ids,
      recordUserId: hub.userId,
      // 参照を安定させるため、1度だけ作る。
      whenOnline: whenOnline.bind(null, connectivity),
      historyViewMemory: createBrowserHistoryViewMemory(identityStore),
      historyPagesMemory,
    },
    listStore: createRoundsListStore({
      hub,
      fetching,
      clock,
      connectivity,
    }),
  };
}

// 同期(同期と、その契機)。
function composeSync(inputs: Inputs, records: Records) {
  const { authenticator, identityStore, connectivity } = inputs;
  const sync = createRoundSync({
    control: records.control,
    refresh: records.refresh,
    session: authenticator,
    connectivity,
  });
  const triggers = createSyncTriggers({
    identityReader: identityStore,
    changes: authenticator,
    visibility: createBrowserVisibility(),
    connectivity,
    sync,
  });
  return { triggers };
}

// オフラインとアプリの更新(Service Workerの登録と、アプリの中のリンクの移動での更新の切り替え)。
function composeOffline(inputs: Inputs, records: Records) {
  const swUpdate = createUpdateActivation({
    host: createBrowserServiceWorker(SW_PATH),
    persistence: records.hub,
    clock: inputs.clock,
    navigation: inputs.pageNavigation,
    deadlineMs: SHORT_WAIT_MS,
  });
  return { swUpdate };
}

// セッション(サインアウトと、セッションの喪失の見張り)。
// 記録の利用者の照合は記録の制御に、端末の識別情報は入口の同じ部品に任せる。
function composeSession(inputs: Inputs, records: Records) {
  return createSession({
    authenticator: inputs.authenticator,
    pageReplace: createBrowserPageLoad(),
    recordUser: records.control,
    identity: inputs.identityStore,
    clock: inputs.clock,
    connectivity: inputs.connectivity,
  });
}

// 設定の分類「アカウント」の手続き(メールアドレスの変更、アカウント削除、Googleアカウントの追加・解除)と、表示に使う概要の記録。
function composeAccount(
  inputs: Inputs,
  records: Records,
  session: ReturnType<typeof createSession>,
): AccountProcedures {
  return {
    changeEmail: createChangeEmail({
      authenticator: inputs.authenticator,
      connectivity: inputs.connectivity,
      clock: inputs.clock,
    }),
    deleteAccount: composeDeleteAccount(inputs, records, session),
    linkGoogle: composeLinkGoogle(inputs),
    summaries: inputs.accountSummaries,
  };
}

// アカウント削除(コードの送付と確認、削除、端末の記録の消去、セッションの終了)。
function composeDeleteAccount(
  inputs: Inputs,
  records: Records,
  session: ReturnType<typeof createSession>,
) {
  return createDeleteAccount({
    authenticator: inputs.authenticator,
    account: createSupabaseAccountDeletion(
      createSupabaseDatabase<AccountDeletionDbSchema>(createClient),
    ),
    // この端末にある、指定した利用者の記録の消去。操作の列、参照データ、このタブの履歴の表示条件を、それぞれ独立に消す(1つの失敗が他を止めない)。
    eraser: createLocalRecordsEraser([
      records.store.erase,
      eraseReferenceSnapshots,
      eraseHistoryViewMemory,
    ]),
    session,
    clock: inputs.clock,
    connectivity: inputs.connectivity,
  });
}

// Googleアカウントの追加・削除(戻りの処理、読み直し、メールの手段の確認、解除)。
function composeLinkGoogle(inputs: Inputs) {
  return createLinkGoogle({
    authenticator: inputs.authenticator,
    emailIdentity: createSupabaseEmailIdentity(
      createSupabaseDatabase<EmailIdentityDbSchema>(createClient),
    ),
    summaries: inputs.accountSummaries,
    connectivity: inputs.connectivity,
  });
}

// チームの画面の読み込みと操作。
function composeTeams(inputs: Inputs) {
  return createTeamCommands({
    gateway: createSupabaseTeamGateway(
      createSupabaseDatabase<TeamsDbSchema>(createClient),
    ),
    sessionReader: inputs.sessionReader,
    connectivity: inputs.connectivity,
    clock: inputs.clock,
    ids: createBrowserUniqueIds(),
  });
}

// アプリで1つの部品を、1度だけ生成して結ぶ。
function composeApp() {
  const inputs = composeInputs();
  const records = composeRecords(inputs);
  const session = composeSession(inputs, records);
  return {
    localIdentity: inputs.localIdentity,
    session,
    account: composeAccount(inputs, records, session),
    closedNoticeStore: createBrowserClosedNoticeStore(),
    teamCommands: composeTeams(inputs),
    roundWindow: records.roundWindow,
    ...composeStores(inputs, records),
    ...composeSync(inputs, records),
    ...composeOffline(inputs, records),
  };
}

// ルートレイアウトはサーバー専用のexport(メタデータ)を持ち、クライアントの処理を持てないため、この入口が起動地点の代わりに、アプリで1度だけ動く部品を生成して始め、アプリの全体を包んで、画面へ状態と変更の方法を渡す。
// 端末の識別情報の記録は、サインイン(新規登録を含む)を含む全ページで有効にする。
export function RootClientEntry({ children }: { children: ReactNode }) {
  const [app] = useState(composeApp);
  // アプリ全体の領域の高さ(根の枠が決める)を、スタンドアロンでは実測の可視の高さに合わせる。
  useAppHeight();
  useEffect(() => app.localIdentity.start(), [app]);
  useEffect(() => {
    app.triggers.start();
  }, [app]);
  useEffect(() => {
    app.swUpdate.start();
  }, [app]);

  return (
    <NextIntlClientProvider {...intlConfig}>
      <RoundWindowProvider roundWindow={app.roundWindow}>
        <RoundsListStoreProvider store={app.listStore}>
          <RoundProceduresProvider procedures={app.procedures}>
            <SessionProvider session={app.session}>
              <AccountProceduresProvider procedures={app.account}>
                <SwUpdateActivator activation={app.swUpdate} />
                <NoticeBanner
                  notices={notices}
                  closedStore={app.closedNoticeStore}
                >
                  <TeamCommandsProvider commands={app.teamCommands}>
                    <AppLinkProvider follow={app.swUpdate.follow}>
                      {children}
                    </AppLinkProvider>
                  </TeamCommandsProvider>
                </NoticeBanner>
              </AccountProceduresProvider>
            </SessionProvider>
          </RoundProceduresProvider>
        </RoundsListStoreProvider>
      </RoundWindowProvider>
    </NextIntlClientProvider>
  );
}
