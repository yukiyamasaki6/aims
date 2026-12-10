// 点数カードに出す日付。ISO形式(YYYY-MM-DD)の年月日の数字を、ロケールやタイムゾーンに頼らずスラッシュでつなぐ(ゼロ埋めのまま)。
export function formatCardDate(roundDate: string): string {
  return roundDate.replaceAll("-", "/");
}
