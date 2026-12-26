import type { PageNavigation } from "./browser-page-navigation";

// Service Workerの登録。
// 例外: updateは失敗で拒否することがあり、手続きが無視する。
export type SwRegistration = {
  // 新しい版があるかを確かめる。新しい版は、届くとすぐに有効になる(Service Workerの元のファイル)。
  update(): Promise<unknown>;
};

// Service Workerの提供元。
// 例外: registerは拒否することがある(Service Workerを使えない環境、スクリプトの取得の失敗など)。手続きが受け止める。controlledとonControllerChangeは、登録の前に呼ばれ、Service Workerを使えない環境でも投げない(制御されていないとし、通知しない)。
export type SwHost = {
  // Service Workerを登録し、その登録を返す。登録済みなら同じ登録を返す。
  register(): Promise<SwRegistration>;
  // 今、この文書をService Workerが制御しているか。
  controlled(): boolean;
  // 制御するService Workerが替わる通知の購読。文書の間、解除しない。
  onControllerChange(listener: () => void): void;
};

export type UpdateActivation = {
  // Service Workerを登録し、制御するService Workerが替わったことを見張る。
  start(): void;
  // アプリの中のリンクで、その経路へ移る。待っている移動はやめる。表示中と同じURL(パスとクエリ)へは移らず、履歴も積まない。
  // 表示中と同じ画面(パス)でクエリだけが違うURLへは、履歴を置き換えて移る(同じ画面を開き直すたびに戻る先を増やさない)。
  // 読み込みの後に新しい版へ替わっていれば、保存を待ってからページ全体を読み込む。替わっていなければ、更新を確かめ、ページを読み込み直さずに移る。
  follow(path: string): void;
  // 新しい版で今のページを読み込み直す(新しい版が端末の保存の形を上げようとしたとき)。
  // 制御するService Workerが替わっていれば、保存を待ってから直ちに読み込み直す。まだなら更新を確かめ、次に替わったときに読み込み直す。
  reloadToLatest(): void;
};

const pathnameOf = (path: string) => path.split(/[?#]/, 1)[0];

// アプリの中のリンクの移動を受け持ち、開いたままの画面を新しい版へ移す。
// 新しい版は届くとすぐに有効になり、表示中の画面は読み込み直さない(古い画面は、読み込みの後にビルドごとのファイルを読まない)。
// この文書の読み込みの後に制御するService Workerが替わったら、次のリンクの移動で、移り先のページ全体を読み込む。移り先は最初から新しい版で表示される。
// 読み込みの時点で制御されていなかった文書(初回の訪問)は、最初の制御の開始を版の替わりに数えない。その文書は、制御を始めたService Workerと同じ版である。
// 保存の途中の操作を失わないため、ページを読み込む経路だけで保存を待つ。
// 更新の確認はリンクの移動のときだけ行う。リンク以外の移動(手続きの後の移動、戻る・進む)では、確かめず、版も切り替えない。
// settled: 呼んだ時点までの端末への保存が終わるまで解決しない(入口が記録の持ち主の保存の完了待ちを渡す)。
export function createUpdateActivation({
  host,
  settled,
  navigation,
}: {
  host: SwHost;
  settled: () => Promise<void>;
  navigation: Pick<
    PageNavigation,
    "begin" | "go" | "replace" | "load" | "loadReplacing" | "reload" | "here"
  >;
}): UpdateActivation {
  let registration: SwRegistration | undefined;
  let replaced = false;
  let reloadRequested = false;

  function reload() {
    void settled().then(() => navigation.reload());
  }

  // 新しい版があるかを確かめる。確認の失敗(オフラインなど)は無視する。
  function checkUpdate() {
    registration?.update().catch(() => {});
  }

  return {
    start() {
      // 登録の前から見張る。登録が解決する前に、新しい版が制御を始めることがあるため。
      let controlled = host.controlled();
      host.onControllerChange(() => {
        if (controlled) replaced = true;
        controlled = true;
        // 読み込み直しを頼まれた後の制御の開始は、最初の1回でも新しい版である(登録が最新のスクリプトを取得する)。
        if (reloadRequested) reload();
      });
      void host
        .register()
        .then((registered) => {
          registration = registered;
        })
        .catch(() => {});
    },
    follow(path) {
      const isLast = navigation.begin();
      const [shown] = navigation.here().split("#");
      if (path === shown) return;
      const replace = pathnameOf(path) === pathnameOf(shown);
      if (replaced) {
        void settled().then(() => {
          // 保存を待つ間に別の操作があれば、移らない。
          if (!isLast()) return;
          if (replace) navigation.loadReplacing(path);
          else navigation.load(path);
        });
        return;
      }
      checkUpdate();
      if (replace) void navigation.replace(path);
      else void navigation.go(path);
    },
    reloadToLatest() {
      if (replaced) {
        reload();
        return;
      }
      reloadRequested = true;
      checkUpdate();
    },
  };
}
