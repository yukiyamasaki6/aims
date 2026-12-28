import { BACK_CONTROL_CLASS, BackIcon } from "./back-control";

// 前の画面・段階へ戻るボタン(矢印だけを見せる)。ダイアログの項目の画面の見出しと、サインインのコード入力の段階が使う。
// label: 読み上げ名。disabled: 処理中など、押せない間。
export function BackButton({
  label,
  onBack,
  disabled = false,
}: {
  label: string;
  onBack: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onBack}
      disabled={disabled}
      aria-label={label}
      className={BACK_CONTROL_CLASS}
    >
      <BackIcon />
    </button>
  );
}
