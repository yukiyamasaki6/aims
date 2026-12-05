"use client";

import { Pencil } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";

// 表示のボタンと入力欄が共有する箱(文字の大きさ14px、左右の余白5px、枠線1px)。表示側は編集可能なときだけペンの幅を右の余白に加える。
const BOX = "h-8 items-center border border-transparent px-[5px] text-sm";

// 編集中の入力欄。Enter(変換中を除く)で確定し、Escで取り消す(どちらも、表示に戻った後に表示のボタンへフォーカスを移す)。入力欄の外の操作(blur)での確定は、移した先のフォーカスを残す。
function TextInput({
  value,
  placeholder,
  label,
  maxLength,
  testId,
  className,
  onChange,
  onFinish,
  inputRef,
}: {
  value: string;
  placeholder: string;
  label: string;
  maxLength?: number;
  testId?: string;
  className?: string;
  onChange: (value: string) => void;
  onFinish: (commit: boolean, refocus: boolean) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  return (
    // 見えない同じ文字(sizer)と入力欄を同じマスに重ね、入力欄の幅を文字に合わせて増減させる(上限は親の幅)。末尾にカーソルの幅(2px)だけを足し、文字の左右の余白を同じにする。入力欄の幅は0にして最小幅を親(マス)の幅にし、入力欄自身の固有の幅(約20文字分)が列の幅に効かないようにする。変換中の未確定文字も、入力欄の値に含まれるので測れる。空のときはプレースホルダーの幅。
    <span
      className={`inline-grid max-w-full min-w-0 grid-cols-[minmax(0,auto)] ${className ?? ""}`}
    >
      <span
        aria-hidden="true"
        className={`invisible col-start-1 row-start-1 overflow-hidden whitespace-pre ${BOX}`}
      >
        {value || placeholder}
        <span className="inline-block w-0.5" />
      </span>
      <Input
        ref={inputRef}
        value={value}
        maxLength={maxLength}
        aria-label={label}
        placeholder={placeholder}
        data-testid={testId}
        className="col-start-1 row-start-1 w-0 min-w-full px-[5px] text-sm md:text-sm"
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => onFinish(true, false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onFinish(false, true);
          } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onFinish(true, true);
          }
        }}
      />
    </span>
  );
}

// 編集に入ったら入力欄へ(文字を全て選択して)、Enter・Escで編集を終えたら表示に戻った後に表示のボタンへ、フォーカスを移す。
function useFocusHandoff(
  editing: boolean,
  inputRef: RefObject<HTMLInputElement | null>,
  buttonRef: RefObject<HTMLButtonElement | null>,
  refocus: RefObject<boolean>,
) {
  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (refocus.current) {
      refocus.current = false;
      buttonRef.current?.focus();
    }
  }, [editing, inputRef, buttonRef, refocus]);
}

// その場で編集する文字の部品。表示のボタンを押すと入力欄に変わり、Enter(変換中を除く)と入力欄の外の操作で確定し、Escで取り消す。確定した値が編集を始めたときの値と異なるときだけ`onCommit`を呼ぶ。確定の後に表示する値は、呼び出し側が`value`で決める。
export function InlineTextEditor({
  value,
  placeholder,
  editLabel,
  inputLabel,
  maxLength,
  disabled = false,
  displayTestId,
  inputTestId,
  className,
  onCommit,
}: {
  value: string;
  placeholder: string;
  editLabel: string;
  inputLabel: string;
  maxLength?: number;
  // 真の間は、表示のボタンを押しても編集を始めない。`disabled`属性ではなく`aria-disabled`で表し、フォーカスは受ける。
  disabled?: boolean;
  displayTestId?: string;
  inputTestId?: string;
  className?: string;
  onCommit: (next: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  // 編集を始めたときの値。編集中は外の値の変化で入力を書き換えない。
  const origin = useRef("");
  // 確定か取り消しの後に届くblurで、二重に確定しない。
  const finished = useRef(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Enter・Escで終えたとき、表示に戻った後に表示のボタンへフォーカスを移す。
  const refocus = useRef(false);

  useFocusHandoff(editing, inputRef, buttonRef, refocus);

  function start() {
    if (disabled) return;
    origin.current = value;
    finished.current = false;
    setDraft(value);
    setEditing(true);
  }

  function finish(commit: boolean, moveFocus: boolean) {
    if (finished.current) return;
    finished.current = true;
    refocus.current = moveFocus;
    setEditing(false);
    if (commit && draft !== origin.current) onCommit(draft);
  }

  if (editing) {
    return (
      <TextInput
        value={draft}
        placeholder={placeholder}
        label={inputLabel}
        maxLength={maxLength}
        testId={inputTestId}
        className={className}
        onChange={setDraft}
        onFinish={finish}
        inputRef={inputRef}
      />
    );
  }
  return (
    <button
      ref={buttonRef}
      type="button"
      data-testid={displayTestId}
      aria-label={editLabel}
      aria-disabled={disabled || undefined}
      onClick={start}
      className={`relative block max-w-full rounded-lg text-left ${className ?? ""} ${BOX} ${value === "" ? "text-muted-foreground" : ""} ${disabled ? "" : "cursor-text hover:bg-muted pr-[27px]"}`}
    >
      <span className="block truncate">
        {value === "" ? placeholder : value}
      </span>
      <Pencil
        aria-hidden="true"
        className={`pointer-events-none absolute top-1/2 size-4 -translate-y-1/2 text-muted-foreground ${disabled ? "left-full" : "right-[5px]"}`}
      />
    </button>
  );
}
