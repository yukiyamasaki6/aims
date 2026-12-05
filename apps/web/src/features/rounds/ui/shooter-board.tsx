import {
  type Announcements,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  type UniqueIdentifier,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { ArrowLeftRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { type Ref, type RefObject, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { RoundOwner } from "../domain/scorecard-types";
import {
  numberChangeOfDrop,
  ownersWithNumber,
} from "../domain/shooter-numbers";
import { OwnerColumn } from "./owner-column";
import { DraggingTag, type TagData } from "./owner-tag";
import { ShooterTable } from "./shooter-table";
import { BOARD_WIDTH_CLASS } from "./tag-board-styles";
import { COLUMN_ID, slotCollision, slotCoordinates } from "./tag-drop-targets";
import type { RoundMembersModel } from "./use-round-members";

const tagDataOf = (active: DragEndEvent["active"]) =>
  active.data.current as TagData;

// 支援技術へ伝える、ドラッグの操作方法と経過。
function useDragAccessibility() {
  const t = useTranslations("rounds");
  const placed = (
    phase: "over" | "end",
    name: string,
    id: UniqueIdentifier,
  ) => {
    if (id === COLUMN_ID) {
      const key =
        phase === "over" ? "membersDragOverColumn" : "membersDragEndColumn";
      return t(key, { name });
    }
    const key = phase === "over" ? "membersDragOver" : "membersDragEnd";
    return t(key, { name, number: String(id) });
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      t("membersDragStart", { name: tagDataOf(active).name }),
    onDragOver: ({ active, over }) => {
      const { name } = tagDataOf(active);
      if (!over) return t("membersDragOutside", { name });
      return placed("over", name, over.id);
    },
    onDragEnd: ({ active, over }) => {
      const { name } = tagDataOf(active);
      if (!over) return t("membersDragCancel", { name });
      return placed("end", name, over.id);
    },
    onDragCancel: ({ active }) =>
      t("membersDragCancel", { name: tagDataOf(active).name }),
  };
  return {
    announcements,
    screenReaderInstructions: { draggable: t("membersDragInstructions") },
  };
}

// ドラッグの状態。ドラッグ中かは`draggingRef`にも書く。
function useTagDrag(
  {
    onFinish,
    onDrop,
  }: {
    onFinish: () => void;
    onDrop: (data: TagData, over: UniqueIdentifier) => void;
  },
  draggingRef: RefObject<boolean>,
) {
  const [activeName, setActiveName] = useState<string | null>(null);
  function setActive(name: string | null) {
    draggingRef.current = name !== null;
    setActiveName(name);
  }
  useEffect(
    () => () => {
      draggingRef.current = false;
    },
    [draggingRef],
  );
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: slotCoordinates }),
  );
  return {
    activeName,
    context: {
      sensors,
      collisionDetection: slotCollision,
      onDragStart: ({ active }: Pick<DragEndEvent, "active">) =>
        setActive(tagDataOf(active).name),
      onDragEnd: ({ active, over }: DragEndEvent) => {
        setActive(null);
        onFinish();
        if (over) onDrop(tagDataOf(active), over.id);
      },
      onDragCancel: () => setActive(null),
    },
  };
}

// 処理中の番号の変更を反映した所有者。画面の状態でなく、操作の後の所有者を示す。
function shownOwners(
  owners: RoundOwner[],
  pending: RoundMembersModel["pending"],
): RoundOwner[] {
  return pending?.operation === "setNumber"
    ? ownersWithNumber(owners, pending.userId, pending.shooterNumber)
    : owners;
}

// 射手の表と「共有中」の列を区切る縦線と、中央でタグを移せることを示す図柄。装飾で、読み上げない。
// 縦線は、1行目のタグの上端(見出し32pxと行の余白4px)から下端まで引き、図柄の所で切る。
function ExchangeMark() {
  return (
    <div
      aria-hidden="true"
      className="flex w-6 shrink-0 flex-col items-center pt-9 text-muted-foreground"
    >
      <span className="w-px flex-1 bg-border" />
      <span className="flex h-8 shrink-0 items-center">
        <ArrowLeftRight className="size-4" />
      </span>
      <span className="w-px flex-1 bg-border" />
    </div>
  );
}

// 射手を登録の画面の本体。射手の表と「共有中」の列を横に並べる。
export function ShooterBoard({
  model,
  owners,
  draggingRef,
  addRef,
  onAdd,
}: {
  model: RoundMembersModel;
  owners: RoundOwner[];
  draggingRef: RefObject<boolean>;
  addRef: Ref<HTMLButtonElement>;
  onAdd: () => void;
}) {
  const accessibility = useDragAccessibility();
  const { activeName, context } = useTagDrag(
    {
      // 置くと、示している追加を取り消せない理由を消す。
      onFinish: model.clearFailure,
      onDrop: (data, over) => {
        const to = over === COLUMN_ID ? null : Number(over);
        const change = numberChangeOfDrop(owners, data, to);
        if (change) void model.setNumber(change.userId, change.shooterNumber);
      },
    },
    draggingRef,
  );
  const { pending } = model;
  const shown = shownOwners(owners, pending);
  const disabled = pending !== null;
  return (
    <DndContext {...context} accessibility={accessibility}>
      <div className={cn("flex min-h-0 flex-1", BOARD_WIDTH_CLASS)}>
        <ShooterTable
          owners={shown}
          disabled={disabled}
          onRemove={(userId) => void model.setNumber(userId, null)}
        />
        <ExchangeMark />
        <OwnerColumn
          owners={shown}
          disabled={disabled}
          addRef={addRef}
          onAdd={onAdd}
        />
      </div>
      <DraggingTag name={activeName} />
    </DndContext>
  );
}
