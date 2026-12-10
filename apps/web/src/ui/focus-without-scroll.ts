// ダイアログとパネルを開いたとき、入力欄へ自動でフォーカスせず、ポップアップ自身へ移す。スマートフォンでキーボードが勝手に出て、画面が動くのを防ぐため。
// Base UIの初期フォーカスは開いた直後の非同期で動き、直後の入力を奪うため、マウント時に同期で移す(ポップアップの`ref`に渡し、`initialFocus={false}`と組にする)。
// 移すときにスクロールの位置を動かさない。
export function focusWithoutScroll(node: HTMLElement | null) {
  node?.focus({ preventScroll: true });
}
