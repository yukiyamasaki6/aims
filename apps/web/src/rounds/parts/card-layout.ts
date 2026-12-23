const ROW_HEIGHT_PX = 60;
const ROW_BORDER_PX = 1;

// 点数カード(行)の寸法。数値は1か所に持ち、行・スケルトン・末尾と0件の領域の高さ(style)と、列の出し分けの幅の段階(下の`stages`)が同じ値を使う。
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
    total: 40,
    menu: 20,
    divider: 1,
    // 所有者の名前の列。表示の文字(12px)の全角4文字分。
    owners: 48,
    // 距離単位の1列。文字の幅44pxに、左右の余白cellPadding(2px)ずつを足した値。右の縦線との間隔になる。
    distanceCell: 48,
    cellPadding: 2,
    // タグの左右の余白の和と、タグの間。
    tagPadding: 6,
    tagGap: 4,
  },
  // 距離のまとまりの上の段(Marked/Unmarked)。最長の「Unmarked」が、列の幅を超えない大きさにする。
  markText: "h-2 text-[8px] leading-[8px] text-muted-foreground font-normal",
  distanceMarkText: "text-[9px] leading-3 text-muted-foreground",
} as const;

// 列の出し分けの幅の段階。一覧(`ul`、`@container`)の幅で、入る列だけを出す。優先順位(高→低)は、合計点(ラウンド単位はメニューの場所とセット)と日付、所有者の名前の列(チームを選んだ点数一覧だけ)、距離一覧(ラウンド単位は4・3・2のうち入る最大のセル数、距離単位は1つ)、種別と弓種のタグ(区分は日付の右の文字で、日付と同じく最小幅に含めるので、段階には現れない)。ラウンド名は残りの幅で「…」で切る。
// 各段階の幅は、一覧の左右の余白(24px)、日付と区分の文字の幅(DATE 87px。text-smの「0000/00/00」の86pxに1pxの余裕。日付の右に区分の文字を間隔8px(gap)で置き、区分は同じ大きさの全角2文字で28px。合わせて87+8+28=123px)、上の固定の幅、列の間隔(gap)の和である。
//   基本(合計点、メニュー、日付と区分): 24 + 123 + 40 + 20 + 8×2 = 223(距離単位はメニューが無く 195)。
//   所有者の名前の列: +48 +1(縦線) +8×2 = +65(段階は223+65=288)。
//   距離一覧のセル数c: +(40c + 6(c-1)) +1(縦線) +8 = +(46c+3)。セル(distance-strip.tsx)は40px(「100m」14pxの36px、8pxの「Unmarked」39px、4桁の小計約27pxが収まる値)で、セルの間は6px。距離単位の1列: +48 +1 +8 = +57。
// Tailwindが読むため、段階のクラスは文字のまま書く。
export const cardStages = {
  // 所有者の名前の列: 223+65。距離単位も同じ段階で出す。
  owners: "hidden @min-[288px]:flex",
  // ラウンド単位の距離一覧(所有者の名前の列なし。ホームと、チームを選んでいない点数一覧): 223+95、+46ずつ。
  // `only`はセル数がcのときだけ出す要素(「+N」)、`from`はセル数がc以上のときに出す要素。
  round: {
    strip: "hidden @min-[318px]:flex",
    width:
      "@min-[318px]:w-[86px] @min-[364px]:w-[132px] @min-[410px]:w-[178px]",
    only: {
      2: "hidden @min-[318px]:flex @min-[364px]:hidden",
      3: "hidden @min-[364px]:flex @min-[410px]:hidden",
      4: "hidden @min-[410px]:flex",
    },
    from: {
      2: "hidden @min-[318px]:flex",
      3: "hidden @min-[364px]:flex",
      4: "hidden @min-[410px]:flex",
    },
  },
  // ラウンド単位の距離一覧(所有者の名前の列あり): 288+95、+46ずつ。
  roundWithOwners: {
    strip: "hidden @min-[383px]:flex",
    width:
      "@min-[383px]:w-[86px] @min-[429px]:w-[132px] @min-[475px]:w-[178px]",
    only: {
      2: "hidden @min-[383px]:flex @min-[429px]:hidden",
      3: "hidden @min-[429px]:flex @min-[475px]:hidden",
      4: "hidden @min-[475px]:flex",
    },
    from: {
      2: "hidden @min-[383px]:flex",
      3: "hidden @min-[429px]:flex",
      4: "hidden @min-[475px]:flex",
    },
  },
  // 距離単位の距離の列(所有者の名前の列なし): 195+57。
  distance: "hidden @min-[252px]:flex",
  // 距離単位の距離の列(所有者の名前の列あり): 195+65+57。
  distanceWithOwners: "hidden @min-[317px]:flex",
} as const;
