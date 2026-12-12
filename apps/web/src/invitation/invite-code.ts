// 招待コードの表示と正規化。

// 表示とコピーに使う招待コード。4文字ごとに「-」で区切る。
export function formatInviteCode(code: string): string {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

// 入力の正規化。「-」を除き、Crockford Base32の規則(小文字は大文字、`O`は`0`、`I`と`L`は`1`)にする。ほかの文字は変えない。
export function normalizeInviteCode(input: string): string {
  return input
    .replaceAll("-", "")
    .toUpperCase()
    .replaceAll("O", "0")
    .replaceAll(/[IL]/g, "1");
}
