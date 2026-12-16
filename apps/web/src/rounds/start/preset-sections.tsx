import { MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  Collapse,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Skeleton,
} from "@/ui";
import { PresetInfo } from "../parts";
import { type Preset, presetDistancesInOrder } from "../rules";

// プリセットの節。見出しと、行の並び。
function PresetSection({
  heading,
  children,
}: {
  heading: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="font-medium text-sm">{heading}</span>
      {children}
    </div>
  );
}

// 読み込み中の2つの節。見出しは先に描き、プリセットの行の場所だけを棒にする(個人1件、公式3件)。行は読み込み後と同じ高さ(50px)にする。
export function PresetListLoading() {
  const t = useTranslations("rounds");
  return (
    <>
      <PresetSection heading={t("presetPersonal")}>
        <div role="status" aria-busy="true" className="flex flex-col gap-2">
          <Skeleton className="h-[50px] rounded-xl" />
        </div>
      </PresetSection>
      <PresetSection heading={t("presetGlobal")}>
        <div role="status" aria-busy="true" className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[50px] rounded-xl" />
          ))}
        </div>
      </PresetSection>
    </>
  );
}

function PresetRow({
  preset,
  selected,
  onSelect,
  onDelete,
}: {
  preset: Preset;
  selected: boolean;
  onSelect: () => void;
  onDelete?: () => void;
}) {
  const t = useTranslations("rounds");
  return (
    <div
      className={cn(
        "relative rounded-xl border bg-card text-card-foreground shadow-sm",
        selected && "border-primary ring-1 ring-primary",
      )}
    >
      {/* このrelativeは、メニューボタンの縦の中央を名前の行に合わせるためのもの。カードの全体(外側のrelative)に合わせると、選んだときの展開の表示を含む高さで中央が決まり、ボタンの位置がずれる。 */}
      <div className="relative">
        <button
          type="button"
          aria-pressed={selected}
          data-testid="round-preset-button"
          onClick={onSelect}
          className={cn(
            "w-full p-3 text-left font-medium",
            onDelete && "pr-10",
          )}
        >
          {preset.name}
        </button>
        {onDelete && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t("presetMenuLabel")}
              data-testid="round-preset-menu-trigger"
              className="-translate-y-1/2 absolute top-1/2 right-1 p-2 text-muted-foreground hover:text-foreground"
            >
              <MoreHorizontal className="size-5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem
                data-testid="round-preset-delete"
                className="text-destructive data-[highlighted]:text-destructive"
                onClick={onDelete}
              >
                {t("delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <Collapse open={selected}>
        <button
          type="button"
          onClick={onSelect}
          className="flex w-full flex-col gap-1 border-t px-3 py-2 text-left text-muted-foreground text-sm focus-visible:-outline-offset-2"
        >
          <PresetInfo
            format={preset.format}
            bowType={preset.bow_type}
            distances={presetDistancesInOrder(preset).map((d) => ({
              key: d.id,
              distance: d.distance,
              isMarked: d.is_marked,
              face: d.target_faces,
              arrowsPerEnd: d.arrows_per_end,
              totalEnds: d.total_ends,
            }))}
          />
        </button>
      </Collapse>
    </div>
  );
}

// 個人プリセットと公式プリセットの2つの節。個人プリセットだけが、削除のメニューを持つ。
export function PresetSections({
  personal,
  global,
  selectedId,
  onToggle,
  onDelete,
}: {
  personal: Preset[];
  global: Preset[];
  selectedId: string | null;
  onToggle: (id: string) => void;
  onDelete: (preset: Preset) => void;
}) {
  const t = useTranslations("rounds");
  return (
    <>
      <PresetSection heading={t("presetPersonal")}>
        {personal.length === 0 ? (
          <p
            data-testid="personal-preset-placeholder"
            className="text-muted-foreground text-sm"
          >
            {t("presetPersonalEmpty")}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {personal.map((preset) => (
              <PresetRow
                key={preset.id}
                preset={preset}
                selected={selectedId === preset.id}
                onSelect={() => onToggle(preset.id)}
                onDelete={() => onDelete(preset)}
              />
            ))}
          </div>
        )}
      </PresetSection>

      <PresetSection heading={t("presetGlobal")}>
        <div className="flex flex-col gap-2">
          {global.map((preset) => (
            <PresetRow
              key={preset.id}
              preset={preset}
              selected={selectedId === preset.id}
              onSelect={() => onToggle(preset.id)}
            />
          ))}
        </div>
      </PresetSection>
    </>
  );
}
