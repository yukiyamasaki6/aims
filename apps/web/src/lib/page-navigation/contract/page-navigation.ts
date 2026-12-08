// 画面の遷移。go: 履歴を積んで、ページを読み込み直さずに進む。replace: 今の履歴を置き換えて、ページを読み込み直さずに進む。load: ページ全体を読み込んで進む。
// 例外: 投げない。
export type PageNavigation = {
  go(path: string): void;
  replace(path: string): void;
  load(path: string): void;
};
