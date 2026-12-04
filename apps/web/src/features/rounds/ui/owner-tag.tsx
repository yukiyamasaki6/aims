import { DragOverlay, useDraggable } from "@dnd-kit/core";
import { GripVertical, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { TAG_CLASS, TAG_ICON_SLOT_CLASS } from "./tag-board-styles";

// ドラッグしているタグの持つ値。`kind`はタグのある場所で、射手の表と「共有中」の列である。
export type TagData = {
  kind: "slot" | "column";
  userId: string;
  name: string;
};

// タグの右端の「×」。六点の図柄の代わりに、同じ位置に置く。
type TagRemove = { label: string; onClick: () => void };

function TagRemoveButton({
  label,
  disabled,
  onClick,
}: TagRemove & { disabled: boolean }) {
  return (
    // 押せる範囲は幅24pxで、図柄の位置(右端から8px内側の16px)から左右へ4pxずつ広げる。名前に使える幅は変えない。
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="group absolute top-0 right-1 flex h-[30px] w-6 cursor-pointer items-center justify-center rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50"
    >
      <span className="flex h-6 w-4 items-center justify-center rounded-sm group-enabled:group-hover:bg-muted">
        <X className="size-4" />
      </span>
    </button>
  );
}

// 動かせることを示す、タグの右端の六点の図柄。装飾で、読み上げない。
function TagGrip() {
  return (
    <span
      aria-hidden="true"
      data-testid="tag-grip"
      className={cn("flex text-muted-foreground", TAG_ICON_SLOT_CLASS)}
    >
      <GripVertical className="size-4" />
    </span>
  );
}

// ドラッグできるタグ。名前と右端の図柄を1つのボタンにしてつかみ、タグ全体が動く。`remove`のあるタグは、図柄の代わりに同じ位置へ「×」を重ね、「×」以外の部分をつかむ。
// タッチでは、射手の表のタグはつかむ部分に触れた移動をドラッグにする。「共有中」の列のタグは、置き先が左の射手の表にあるため、つかむ部分に触れた横の移動をドラッグ、縦の移動を並びのスクロールにする。
// `fadedNumber`は、薄く示すタグ(「共有中」の列の、番号を持つ所有者)の番号で、読み上げに添える。`remove`は、その「×」である。
export function DragTag({
  data,
  disabled,
  fadedNumber = null,
  remove,
}: {
  data: TagData;
  disabled: boolean;
  fadedNumber?: number | null;
  remove?: TagRemove;
}) {
  const t = useTranslations("rounds");
  const drag = useDraggable({
    // 同じ利用者のタグは射手の表と「共有中」の列の両方にあるため、場所をIDに含める。
    id: `${data.kind}:${data.userId}`,
    data,
    disabled,
    attributes: { roleDescription: t("membersDragRole") },
  });
  return (
    <span
      ref={drag.setNodeRef}
      className={cn(
        TAG_CLASS,
        "relative has-[[data-drag-handle]:focus-visible]:border-ring has-[[data-drag-handle]:focus-visible]:ring-3 has-[[data-drag-handle]:focus-visible]:ring-ring/50",
        (disabled || drag.isDragging) && "opacity-50",
      )}
    >
      <button
        type="button"
        ref={drag.setActivatorNodeRef}
        {...drag.attributes}
        {...drag.listeners}
        data-drag-handle
        data-testid="owner-tag"
        className={cn(
          "flex h-full min-w-0 flex-1 select-none items-center rounded-lg pl-2 text-left outline-none",
          data.kind === "slot" ? "touch-none" : "touch-pan-y",
          disabled ? "cursor-default" : "cursor-grab",
        )}
      >
        {/* 薄くするのは名前だけにし、「×」は操作できる濃さのままにする。 */}
        <span
          className={cn(
            "flex min-w-0 flex-1",
            fadedNumber !== null && "opacity-50",
          )}
        >
          <TagLabel name={data.name} fadedNumber={fadedNumber} />
        </span>
        {/* 「×」を重ねる場所は、図柄の場所と同じ幅にする。 */}
        {remove ? <span className={TAG_ICON_SLOT_CLASS} /> : <TagGrip />}
      </button>
      {remove && <TagRemoveButton {...remove} disabled={disabled} />}
    </span>
  );
}

function TagLabel({
  name,
  fadedNumber,
}: {
  name: string;
  fadedNumber: number | null;
}) {
  const t = useTranslations("rounds");
  return (
    <>
      <span className="truncate">{name}</span>
      {fadedNumber !== null && (
        <span className="sr-only">
          {t("shooterLabel", { number: String(fadedNumber) })}
        </span>
      )}
    </>
  );
}

// 動かしているタグ。ダイアログは位置の指定に移動を使うため、ダイアログの外に描く。幅はつかんだタグと同じである。
export function DraggingTag({ name }: { name: string | null }) {
  return createPortal(
    <DragOverlay dropAnimation={null} className="pointer-events-none">
      {name !== null && (
        <div className={cn(TAG_CLASS, "pl-2 shadow-lg")}>
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <TagGrip />
        </div>
      )}
    </DragOverlay>,
    document.body,
  );
}
