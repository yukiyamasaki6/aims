// アプリとして入れる確認(Chromium系の`beforeinstallprompt`)を、ブラウザの機能で扱う。例外は投げず、結果で返す。

// 確認のイベントを保管する、文書(window)のプロパティの名前。受け取るスクリプトと、確認を出す側の両方が使う。
const STORED_EVENT_NAME = "aimsInstallPrompt";

const stored = `window[${JSON.stringify(STORED_EVENT_NAME)}]`;
// ルートレイアウトの<head>に置くスクリプト。どの画面でも、水和の前からイベントを受け取り、既定の動き(ブラウザの自動の案内)を止めて保管する。
// 知らせ直されたら新しいものに置き換え、userChoiceが決まったとき(まだ保管していれば)とappinstalledが届いたときに捨てる。
export const INSTALL_PROMPT_SCRIPT = `addEventListener("beforeinstallprompt",function(e){e.preventDefault();${stored}=e;function d(){if(${stored}===e)delete ${stored}}e.userChoice.then(d,d)});addEventListener("appinstalled",function(){delete ${stored}})`;

// ブラウザが知らせるイベントのうち、使う部分。標準の型定義に無いため、ここで書く。
type InstallPromptEvent = Event & { prompt(): Promise<unknown> };

export type BrowserInstallPrompt = {
  // 保管されたイベントでブラウザの確認を出す。使えるイベントが無いか、確認を出せなかったときは偽。
  prompt(): Promise<boolean>;
};

export function createBrowserInstallPrompt(): BrowserInstallPrompt {
  return {
    async prompt() {
      const event = (
        window as unknown as Record<string, InstallPromptEvent | undefined>
      )[STORED_EVENT_NAME];
      if (event === undefined) return false;
      try {
        await event.prompt();
        return true;
      } catch {
        return false;
      }
    },
  };
}
