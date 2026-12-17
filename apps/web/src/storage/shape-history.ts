// 端末の保存の形の版の規則の表と、その段の適用。表は値の持ち主が型の隣に持ち、この単位は表の型と適用だけを持つ。
// 版k-1→kの段を、保存の版の次から現在の版まで順に適用する。版を飛ばした保存も、1版ずつ経た保存と同じ結果になる。
import type { StorageHandle } from "./browser-storage";

// 段の中の1つの対象の扱い。変換の関数は、その段に書いたその版の形の値を受け、次の版の形の値を返す。返せない値には投げる。
// 変換の関数の入力と出力の型は、現在の型を参照せず、その段に書いたその版の形にする(後の版で型を変えても、古い段の意味が変わらないように)。
export type ShapeRule =
  | { kind: "keep" }
  | { kind: "erase" }
  | { kind: "convert"; convert(previous: never): unknown };

// 版k-1→kの段。書かない対象は「そのまま」。
export type ShapeStep<Target extends string> = {
  version: number;
  rules: Partial<Record<Target, ShapeRule>>;
};

// 規則の表。床はそれより前の版の値を引き継がない版で、段の版は床+1から1ずつ増える。
export type ShapeHistory<Target extends string> = {
  floor: number;
  steps: readonly ShapeStep<Target>[];
};

// 小さな保存の1つの名前の表。版の印の無い値は版1で、`readFirst`が配布済みの文字列を版1の値にする(読めなければ投げる)。
// `writeFirst`は版1の書き方で、現在の版が1の間だけ使う(配布済みと同じ文字列を書く)。
// 型の引数は現在の版の値の型で、表の中身からは決まらない(版1の読み書きと段は、それぞれの版の形を扱う)。取っ手を作るときに型の引数で渡す。
export type ValueShapeHistory<_T> = ShapeHistory<"value"> & {
  floor: 1;
  readFirst(raw: string): unknown;
  writeFirst(value: unknown): string;
};

// 現在の版。最後の段の版で、段が無ければ床。
export function currentVersion<Target extends string>(
  history: ShapeHistory<Target>,
): number {
  return history.steps.at(-1)?.version ?? history.floor;
}

// 保存の版から現在の版まで、適用する段を昇順で返す。床より前(新規の0を含む)なら、作り直して床の次から全ての段を当てる。
// 現在より新しい保存の版では、段は空である(その扱いは呼び手が決める)。
// 段の型は表の段の型のままにする(段に定義を足した表は、その定義も受け取る)。
export function stepsAfter<Step extends ShapeStep<string>>(
  history: { floor: number; steps: readonly Step[] },
  storedVersion: number,
): { rebuild: boolean; steps: readonly Step[] } {
  const rebuild = storedVersion < history.floor;
  const from = rebuild ? history.floor : storedVersion;
  return {
    rebuild,
    steps: history.steps.filter((step) => step.version > from),
  };
}

// 版の印。版2以上の値を`{"aims:shape-version": 版, "value": 値}`のJSONで書く。
// 版1の形(生の文字列、JSONのオブジェクト、配列)はこのキーを持たないので、印と読み違えない。
const VERSION_KEY = "aims:shape-version";

function markedOf(raw: string): { version: number; value: unknown } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || !(VERSION_KEY in parsed))
    return null;
  const marked = parsed as { [VERSION_KEY]: unknown; value?: unknown };
  const version = marked[VERSION_KEY];
  return typeof version === "number" ? { version, value: marked.value } : null;
}

type Upgraded =
  | { kind: "value"; value: unknown }
  // 消す段に当たった、読めない、変換できなかった値。
  | { kind: "gone" }
  // 現在より新しい版の値(新しい版のタブが使っているかもしれない)。
  | { kind: "newer" };

function upgradeValue<T>(history: ValueShapeHistory<T>, raw: string): Upgraded {
  try {
    const marked = markedOf(raw);
    let value = marked ? marked.value : history.readFirst(raw);
    const version = marked ? marked.version : 1;
    if (version > currentVersion(history)) return { kind: "newer" };
    const { rebuild, steps } = stepsAfter(history, version);
    if (rebuild) return { kind: "gone" };
    for (const step of steps) {
      const rule = step.rules.value;
      if (rule?.kind === "erase") return { kind: "gone" };
      if (rule?.kind === "convert") value = rule.convert(value as never);
    }
    return { kind: "value", value };
  } catch {
    return { kind: "gone" };
  }
}

// 版付きの値の取っ手。読むときに、値の版の次から現在の版までの段を適用する。結果は書き戻さず、次に書くときに現在の版で書く。
// 消す段に当たった値、読めない値、変換できなかった値は、その値を消してnullを返す。現在より新しい版の値は、消さずにnullを返す。
// 保存の文字列が変わらない間は、同じ値(同じ参照)を返す。
export function versionedValueOf<T>(
  handle: StorageHandle,
  history: ValueShapeHistory<T>,
): { read(): T | null; write(value: T): void; remove(): void } {
  const version = currentVersion(history);
  // 最後に読めた保存の文字列と、その値。
  let cached: { raw: string; value: T } | null = null;
  return {
    read() {
      const raw = handle.read();
      if (raw === null) return null;
      if (cached?.raw === raw) return cached.value;
      const upgraded = upgradeValue(history, raw);
      if (upgraded.kind === "newer") return null;
      if (upgraded.kind === "gone") {
        handle.remove();
        return null;
      }
      cached = { raw, value: upgraded.value as T };
      return cached.value;
    },
    write(value) {
      handle.write(
        version === 1
          ? history.writeFirst(value)
          : JSON.stringify({ [VERSION_KEY]: version, value }),
      );
    },
    remove: () => handle.remove(),
  };
}
