// ページ全体を読み込む遷移。前の利用者の画面の状態とメモリ上の内容を捨てる。
// 例外: 投げない。
export type PageReplace = {
  // 今の場所(パス、クエリ、ハッシュ)。
  here(): string;
  // 行き先を読み込んで、今の場所を置き換える。履歴を残さない。
  replace(path: string): void;
  // 今の文書を、ハッシュを保って読み込み直す。
  reload(): void;
};
