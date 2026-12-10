"use client";

import { Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { Input } from "@/components/ui/input";

// 表示のボタンと入力欄が共有する箱(文字の大きさ14px、左右の余白5px、枠線1px)。表示側は編集可能なときだけペンの幅を右の余白に加える。
const BOX = "h-8 items-center border border-transparent px-[5px] text-sm";

// 編集中の入力欄。Enter(変換中を除く)と入力欄の外の操作(blur)で確定し、Escで取り消す。
function TextInput({
  value,
  placeholder,
  label,
  maxLength,
  testId,
  className,
  onChange,
  onFinish,
}: {
  value: string;
  placeholder: string;
  label: string;
  maxLength?: number;
  testId?: string;
  className?: string;
  onChange: (value: string) => void;
  onFinish: (commit: boolean) => void;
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
        ref={selectOnMount}
        value={value}
        maxLength={maxLength}
        aria-label={label}
        placeholder={placeholder}
        data-testid={testId}
        className="col-start-1 row-start-1 w-0 min-w-full px-[5px] text-sm md:text-sm"
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => onFinish(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onFinish(false);
          } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onFinish(true);
          }
        }}
      />
    </span>
  );
}

// 入力欄は編集に入ったときに作られるため、作られたら文字を全て選択してフォーカスを移す。
function selectOnMount(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

// その場で編集する文字の部品。表示のボタンを押すと入力欄に変わり、Enter(変換中を除く)と入力欄の外の操作で確定し、Escで取り消す。確定した値が編集を始めたときの値と異なるときだけ`onCommit`を呼ぶ。確定の後に表示する値は、呼び出し側が`value`で決める。
export function InlineTextEditor({
  value,
  placeholder,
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
  inputLabel: string;
  maxLength?: number;
  // 真の間は、表示のボタンを無効にし、編集を始めない。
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

  function start() {
    origin.current = value;
    finished.current = false;
    setDraft(value);
    setEditing(true);
  }

  function finish(commit: boolean) {
    if (finished.current) return;
    finished.current = true;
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
      />
    );
  }
  return (
    <button
      type="button"
      data-testid={displayTestId}
      disabled={disabled}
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
