"use client";

import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useId, useState } from "react";
import { BusyButton } from "./busy-button";
import { Dialog, DialogContent } from "./dialog";
import { FieldError } from "./field-error";
import { Input } from "./input";
import { useOperation } from "./use-operation";

type NameFields = {
  label: string;
  // 開いたときの値。同じ値の確定は送らない(開いている間にほかの人が変えた名前を戻さないため)。
  value: string;
  maxLength?: number;
  // 欄が空のときに、薄い文字で示す内容。
  placeholder?: string;
  submitLabel?: string;
  // 送らない入力の理由。送れるならnull。
  validate?: (name: string) => string | null;
  // 保存する。失敗は利用者に示す文を返し、成功はnull。
  onSave: (name: string) => string | null | Promise<string | null>;
};

// 名前の1つの欄と、その下の幅いっぱいの確定。入力の検査の失敗は欄の下、保存の失敗は確定の下に、入力を保ったまま示す。保存の成功と、同じ値の確定で`onDone`を呼ぶ。
export function NameForm({
  label,
  value,
  maxLength,
  placeholder,
  submitLabel,
  validate,
  onSave,
  onDone,
  onBusyChange,
  busy: heldBusy = false,
}: NameFields & {
  // 呼び出し側が持つ処理中。この部品が取り外されても続く保存を、重ねて送らないために使う。
  busy?: boolean;
  onDone?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const t = useTranslations("shared");
  const inputId = useId();
  const errorId = useId();
  const [opened] = useState(value);
  const [draft, setDraft] = useState(value);
  // 入力の検査の失敗は欄に、保存(通信)の失敗はボタンの下に示す。
  const [invalid, setInvalid] = useState<string | null>(null);
  const { pending, failure, setFailure, run } = useOperation<true, string>();
  const busy = heldBusy || pending !== null;
  // 処理中かを親へ知らせる。取り外された後に開き直すと、描き直しの最初の通知が処理中を解く。
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const rejected = validate?.(draft) ?? null;
    setInvalid(rejected);
    setFailure(null);
    if (rejected !== null) return;
    if (draft === opened) return onDone?.();
    const failed = await run(
      true,
      async () => onSave(draft),
      (result) => result,
    );
    if (failed === null) onDone?.();
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => void submit(event)}
    >
      <FieldError errorId={errorId} error={invalid ?? undefined}>
        {(aria) => (
          <>
            <label htmlFor={inputId} className="text-muted-foreground text-xs">
              {label}
            </label>
            <Input
              id={inputId}
              value={draft}
              maxLength={maxLength}
              placeholder={placeholder}
              onChange={(event) => setDraft(event.target.value)}
              {...aria}
            />
          </>
        )}
      </FieldError>
      <BusyButton type="submit" className="w-full" busy={busy}>
        {submitLabel ?? t("nameSave")}
      </BusyButton>
      {failure !== null && (
        <p role="alert" className="text-center text-destructive text-sm">
          {failure}
        </p>
      )}
    </form>
  );
}

// 名前を編集するダイアログ。見出しは読み上げ専用。背景とEscは保存せずに閉じる。送る間は閉じない。
export function NameEditDialog({
  open,
  onOpenChange,
  title,
  description,
  ...fields
}: NameFields & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) return;
        onOpenChange(next);
      }}
    >
      {/* ほかのダイアログの中から開くことがあるため、nestedにする。 */}
      <DialogContent nested aria-label={title}>
        <div className="flex flex-col gap-3">
          {description && <p className="text-sm">{description}</p>}
          <NameForm
            {...fields}
            onDone={() => onOpenChange(false)}
            onBusyChange={setBusy}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

// 鉛筆を添えた名前のボタン。押すと名前を編集するダイアログを開く。
export function EditableName({
  placeholder,
  testId,
  className,
  disabled,
  ...dialog
}: NameFields & {
  title: string;
  // 名前が空のときに、薄い文字で示す内容。
  placeholder: string;
  testId?: string;
  className?: string;
  // 真の間は、ボタンを押せず、ダイアログを開かない。
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const empty = dialog.value === "";
  return (
    <>
      <button
        type="button"
        data-testid={testId}
        disabled={disabled}
        onClick={() => setOpen(true)}
        className={`relative block h-8 max-w-full cursor-pointer items-center rounded-lg border border-transparent pr-[27px] pl-[5px] text-left text-sm enabled:hover:bg-muted disabled:cursor-default ${empty ? "text-muted-foreground" : ""} ${className ?? ""}`}
      >
        <span className="block truncate">
          {empty ? placeholder : dialog.value}
        </span>
        <Pencil
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-[5px] size-4 -translate-y-1/2 text-muted-foreground"
        />
      </button>
      <NameEditDialog {...dialog} open={open} onOpenChange={setOpen} />
    </>
  );
}
