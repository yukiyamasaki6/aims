// 画面の遷移と今の場所。例外: 投げない。
// go・replaceは、ページを読み込み直さずに移る(go: 履歴を積む、replace: 今の履歴を置き換える)。
// load・loadReplacing・reloadは、ページ全体を読み込み、前の画面の状態とメモリ上の内容を捨てる(load: 履歴を積む、loadReplacing: 履歴を残さない、reload: 今の文書をハッシュを保って読み込み直す)。
// here: 今の場所(パス、クエリ、ハッシュ)。
export type PageNavigation = {
  go(path: string): void;
  replace(path: string): void;
  load(path: string): void;
  loadReplacing(path: string): void;
  reload(): void;
  here(): string;
};
