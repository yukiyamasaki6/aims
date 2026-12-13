// 開始の画面に出すプリセットの一覧と、選んでいるプリセットを決める。
import type { FetchView } from "@/action";
import type { Preset, Presets } from "../rules";

export type PresetListView =
  | {
      status: "ok";
      personal: Preset[];
      global: Preset[];
      // 選んでいるプリセット。選んでいないか、一覧に無ければnull。
      selected: Preset | null;
    }
  | { status: "loading"; selected: null }
  | { status: "offline" | "error"; selected: null };

// 取得の結果がokでなければ、端末の写しがあれば写しを、無ければ取得の状態を見せる(オフラインでもプリセットで開始できる)。
// 取得できたら、取得の結果を見せる。この画面で削除した個人のプリセットは除く。
export function presetListOf(
  fetched: FetchView<Presets>,
  saved: Presets | null,
  removedIds: readonly string[],
  selectedId: string | null,
): PresetListView {
  let presets: Presets;
  if (fetched.status === "ok") presets = fetched.data;
  else if (saved) presets = saved;
  else return { status: fetched.status, selected: null };
  const personal = presets.personal.filter((p) => !removedIds.includes(p.id));
  const { global } = presets;
  const selected =
    [...personal, ...global].find((p) => p.id === selectedId) ?? null;
  return { status: "ok", personal, global, selected };
}
