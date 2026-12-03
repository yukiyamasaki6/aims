const ROW_HEIGHT_PX = 60;
const ROW_BORDER_PX = 1;

// 点数カード(行)の寸法。数値は1か所に持ち、行・スケルトン・末尾と0件の領域の高さ(style)、幅と列の出し分けの計算(card-columns.ts)、1ページの件数の計算(use-history-pages.ts)が同じ値を使う。
export const cardLayout = {
  // 行の高さ(上下の余白6px×2+内側48px)。内側は3段: 距離一覧は Marked/Unmarked 12px+距離20px+小計16px、左の塊は 上から日付14px・ラウンド名12px・タグ17px(下の`lines`。上7px・ラウンド名とタグの間4px・下6pxを含めて60px)。
  heightPx: ROW_HEIGHT_PX,
  // 境界線を含む1件分の高さ。行の間隔は0。
  pitchPx: ROW_HEIGHT_PX + ROW_BORDER_PX,
  // 左右の12pxは、押せる行のhoverの背景を内容の外へ広げる(リストを-mx-3で広げ、内容は本文の端にそろう)。
  padding: "px-3 py-1.5",
  // 左の塊の縦の割り振り(行の高さ60pxの全体。行の上下の余白6pxを含めて塊が使う)。値はすべて整数px。見た目の余白は、囲みではなく文字を基準にする: カードの上端から日付の文字、ラウンド名の文字の下からタグの文字の上、タグの文字の下からカードの下端、縦線から文字の左端。日付とラウンド名は密着(隙間0)。
  // 日付14px(文字の上の余白2px)、ラウンド名12px(文字10pxで上下に1pxずつ)、タグの囲み17px(文字11px+上下3px)。
  // 余白M=8pxだと合計が58pxで2px余る(3M+34=60はMが整数にならない)。余りは上と下に1pxずつ置き、上と下は9px、間と左は8px。
  // 上7px(=9-日付の文字の上2px) + 日付14 + ラウンド名12 + nameToTag 4px(=8-名前の文字の下1px-囲みの上3px) + タグ17 + 下6px(=9-囲みの下3px) = 60px。
  lines: { top: 7, date: 14, name: 12, nameToTag: 4, tag: 17 },
  widthPx: {
    gap: 8,
    // 所有者の名前の列の縦線と、左の塊の文字(日付・ラウンド名・タグの文字)の左端の間(タグの囲みはtagPadding/2だけ左に出る)。左の余白M(8px)と同じにする。
    ownersGap: 8,
    total: 40,
    menu: 20,
    divider: 1,
    // 中央の距離・小計の1列(「100m」14pxの約35px、7.5pxの「Unmarked」約34.6px、4桁の小計約27pxが収まる値)と、列の間の区切り。
    roundCell: 38,
    roundSeparator: 6,
    // 距離単位の1列。文字の幅44pxに、左右の余白cellPadding(2px)ずつを足した値。右の縦線との間隔になる。
    distanceCell: 48,
    cellPadding: 2,
    // タグの左右の余白の和と、タグの間。
    tagPadding: 6,
    tagGap: 4,
  },
  // 文字の幅の測定に使う文字の大きさ・太さ(日付はtext-sm、タグは11pxの通常の太さ)。
  dateFont: { fontSize: "14px" },
  // 所有者の名前の列の幅の測定に使う文字の大きさ。列の幅は日付と同じ14pxの全角4文字分(57px)で、表示の文字(text-xs、12px)より広く、以前の幅を保つ。
  ownerFont: { fontSize: "14px" },
  // ラウンド名は10px(タグの11pxより小さい)、行の高さ12px。
  nameFont: { fontSize: "10px" },
  tagFont: { fontSize: "11px", fontWeight: "400" },
  // 距離のまとまりの上の段(Marked/Unmarked)。最長の「Unmarked」が、下の段の「100m」の幅を超えない大きさにする。
  markText: "h-2 text-[7.5px] leading-[8px] text-muted-foreground font-normal",
  distanceMarkText: "text-[9px] leading-3 text-muted-foreground",
  // 距離・小計の列の間の区切り線。距離と小計の2段にまたがる1本で、カードの縦線と同じ色・太さ(長さだけ短い)。
  columnDivider: "h-6 w-px bg-border",
} as const;
