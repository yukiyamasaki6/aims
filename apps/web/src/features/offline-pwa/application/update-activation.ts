import type { Clock } from "@/lib/clock/contract/clock";
import type { PageNavigation } from "@/lib/page-navigation/contract/page-navigation";

// Service Workerの登録。waitingは、待機中の版が今あるかを同期で返す。
// 例外: skipWaitingは投げない。updateは失敗で拒否することがあり、手続きが無視する。
export type SwRegistration = {
  readonly waiting: boolean;
  // 待機中の版へSKIP_WAITINGを送る。
  skipWaiting(): void;
  update(): Promise<void>;
};

// Service Workerの提供元。
// 例外: registerは拒否することがある(スクリプトの取得の失敗など)。手続きが受け止め、その文書では切り替えない。onControllerChangeは投げない。
export type SwHost = {
  // Service Workerを登録し、その登録を返す。登録済みなら同じ登録を返す。
  register(): Promise<SwRegistration>;
  // 制御するService Workerが替わる通知の購読。解除する関数を返す。
  onControllerChange(listener: () => void): () => void;
};

// 保存の途中の操作が全て終わるまで解決しない。
type PersistenceWait = {
  whenPersisted(): Promise<void>;
};

export type UpdateActivation = {
  // Service Workerを登録し、登録を保持する。
  start(): void;
  // 画面の経路が変わった。更新の確認を行う。
  pathChanged(): void;
  // アプリの中のリンクで、その経路へ移る。待機中の版があれば、切り替えてからページ全体を読み込む。無ければ、ページを読み込み直さずに移る。
  follow(path: string): void;
};

type Dependencies = {
  host: SwHost;
  persistence: PersistenceWait;
  clock: Clock;
  navigation: Pick<PageNavigation, "go" | "load">;
  // 1回の切り替えがリンクの押下から共有する期限(ms)。
  deadlineMs: number;
};

// 待機中の版を有効にする。押下から1つの期限を共有する。
// 順序は、SKIP_WAITINGの送信(1回)、controllerchangeの待ち、ページを読み込む直前の保存の再確認。
// 保存の途中の操作を失わないため、ページを読み込む経路だけで保存を待つ。
// 期限までに済めばdone(true)、済まなければdone(false)を呼ぶ。中止はできず、始めた切り替えは終わるまで進む。
function switchToWaiting(
  { host, persistence, clock, deadlineMs }: Dependencies,
  registration: SwRegistration,
  done: (switched: boolean) => void,
): void {
  let unsubscribe: (() => void) | undefined;
  // Promiseの実行関数は同期で呼ばれるため、期限の取り消しはここで必ず決まる。
  let cancelDeadline!: () => void;
  const deadline = new Promise<false>((resolve) => {
    cancelDeadline = clock.after(deadlineMs, () => resolve(false));
  });

  const run = async () => {
    const changed = new Promise<true>((resolve) => {
      unsubscribe = host.onControllerChange(() => resolve(true));
    });
    registration.skipWaiting();
    if (!(await Promise.race([changed, deadline]))) return false;
    return Promise.race([
      persistence.whenPersisted().then(() => true),
      deadline,
    ]);
  };

  void run().then((switched) => {
    cancelDeadline();
    unsubscribe?.();
    done(switched);
  });
}

// アプリの中のリンクの移動を受け持ち、待機中の版があれば、移る前に有効にしてから移り先のページを読み込む。
// アプリの中の移動はページを読み込み直さないため、これが開いたままの画面が新しい版へ移る機会になる。移り先は最初から新しいビルドで表示される。
// 経路の変化ごとに、待機の有無によらず更新を確認し、見つかった版は次のリンクの移動で切り替える。
// 登録の保持の前の移動、切り替えの失敗、リンク以外の移動(手続きの移動、戻る・進む)では切り替えない。切り替えを諦めたときは、古い版のまま移る。
// 切り替えの間のリンクの押下は無視する。
export function createUpdateActivation(deps: Dependencies): UpdateActivation {
  const { host, navigation } = deps;
  let registration: SwRegistration | undefined;
  let switching = false;

  return {
    start() {
      void host
        .register()
        .then((registered) => {
          registration = registered;
        })
        .catch(() => {});
    },
    // 経路の変化のあと、更新を確認する。失敗は無視する。
    pathChanged() {
      registration?.update().catch(() => {});
    },
    follow(path) {
      if (switching) return;
      if (!registration?.waiting) return navigation.go(path);
      switching = true;
      switchToWaiting(deps, registration, (switched) => {
        switching = false;
        if (switched) navigation.load(path);
        else navigation.go(path);
      });
    },
  };
}
