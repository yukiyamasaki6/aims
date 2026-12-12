import { marked } from "marked";
import type { LegalKind, LegalPageView } from "./legal-version";
import { LegalNotice, LegalRevisionHistory } from "./legal-versions";

// Markdownから作る要素にはクラスを付けられないため、見た目は包む要素の子孫セレクタで付ける。
// 文書の頭(題名、施行日、版の案内)の見た目。題名は大きめの見出しにし、施行日と案内は本文と同じ色の行として続け、本文との間に線を引く。
const HEAD_STYLE = [
  "border-b pb-6 text-sm leading-relaxed",
  "[&_h1]:mb-3 [&_h1]:font-heading [&_h1]:text-2xl [&_h1]:leading-snug [&_h1]:font-medium [&_p]:m-0",
].join(" ");

// 本文の要素の見た目。
const DOCUMENT_STYLE = [
  "pt-3 text-sm leading-relaxed",
  // 条の見出しは、区画の見出し(SectionHeading)と同じ大きさと太さにする。
  "[&_h2]:mt-8 [&_h2]:mb-3 [&_h2]:text-base [&_h2]:font-semibold",
  "[&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:font-medium",
  "[&_p]:my-3",
  "[&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_li]:my-1",
  "[&_strong]:font-semibold",
  "[&_a]:underline [&_a]:underline-offset-2",
  // 表は、点数の表と同じ丸角の枠(rounded-xl、border、bg-card)に入れ、行の間だけに線を引く(RowList)。幅は内容に合わせ、本文の幅を超える分は横にスクロールする。
  // 見出しの行は、本文の行と見分けやすいよう地を塗り、文字は本文と同じ色にする。
  "[&_table]:my-4 [&_table]:block [&_table]:w-max [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:rounded-xl [&_table]:border [&_table]:bg-card [&_table]:border-separate [&_table]:border-spacing-0",
  "[&_th]:border-b [&_th]:bg-muted [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:align-bottom [&_th]:font-medium",
  "[&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_tbody_tr+tr_td]:border-t",
].join(" ");

// 文書のMarkdownを、頭(題名から施行日の段落まで)と本文に分けてHTMLにする。文書は題名、施行日の段落、本文の順に書く。
function documentHtmlOf(markdown: string): { head: string; body: string } {
  const tokens = marked.lexer(markdown);
  const headEnd = tokens.findIndex((token) => token.type === "paragraph") + 1;
  return {
    head: marked.parser(tokens.slice(0, headEnd)),
    body: marked.parser(tokens.slice(headEnd)),
  };
}

// 利用規約・プライバシーポリシーの画面。文書の頭(題名、施行日、版の案内)、本文、改定履歴を並べる。フックを使わず、サーバーで描く(Markdownの変換はクライアントへ送らない)。
// markdown: `view.version`の本文。リポジトリで運営者が書く文書で、利用者の入力を含まない。
export function LegalScreen({
  kind,
  view,
  markdown,
}: {
  kind: LegalKind;
  view: LegalPageView;
  markdown: string;
}) {
  const { head, body } = documentHtmlOf(markdown);
  return (
    <main className="mx-auto w-full max-w-3xl p-8">
      <header className={HEAD_STYLE}>
        <div
          // biome-ignore lint/security/noDangerouslySetInnerHtml: 本文はリポジトリで運営者が書く文書で、利用者の入力を含まない。
          dangerouslySetInnerHTML={{
            // biome-ignore lint/style/useNamingConvention: Reactが定める名前
            __html: head,
          }}
        />
        <LegalNotice kind={kind} notice={view.notice} />
      </header>
      <div
        className={DOCUMENT_STYLE}
        // biome-ignore lint/security/noDangerouslySetInnerHtml: 本文はリポジトリで運営者が書く文書で、利用者の入力を含まない。
        dangerouslySetInnerHTML={{
          // biome-ignore lint/style/useNamingConvention: Reactが定める名前
          __html: body,
        }}
      />
      <LegalRevisionHistory kind={kind} history={view.history} />
    </main>
  );
}
