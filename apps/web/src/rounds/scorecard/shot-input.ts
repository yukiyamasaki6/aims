// 点数の入力の、画面の寿命の状態(指しているマス、選んでいる射手、戻す・進むの列)と、その操作の判断。
// マスへの書き込みは、記録の持ち主の意図(`setShot`)として渡し、戻りの状態から次に指すマスを決める。
import {
  type Distance,
  type RoundOwner,
  type RoundState,
  type Shot,
  type ShotCell,
  type ShotValue,
  shotAt,
  shotValueAt,
} from "../rules";
import {
  adjacentCell,
  firstEmptyCell,
  type Pointer,
  reconcilePointer,
} from "./pointer";

// マス1つへの1回の書き込み。戻すは`before`、進むは`after`の値でそのマスを書く(nullは矢の無い状態)。
type HistoryEntry = {
  cell: ShotCell;
  before: ShotValue | null;
  after: ShotValue | null;
};

export type ShotInputState = {
  pointer: Pointer;
  // 選んだ射手の番号。選んでいなければundefined(既定は`selectedShooterNumber`)。画面の中だけで持ち、保存しない。
  chosen: number | undefined;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  // 利用者の操作で指すマスを決めた回数。増えるたびに、指すマスの行が見えるようにする(他の端末の変化では増えない)。
  moves: number;
};

// 操作が読む、今のラウンドと、書き込みの口。
export type ShotInputContext = {
  state: Pick<RoundState, "distances" | "shots" | "owners">;
  // 操作する利用者(端末の記録の利用者)。
  userId: string | null;
  // マスを値にする意図。適用後の状態と、書く前の値を返す。
  setShot(
    cell: ShotCell,
    value: ShotValue | null,
  ): {
    state: Pick<RoundState, "distances" | "shots">;
    before: ShotValue | null;
  };
};

// 開いたときの状態。入力中のラウンドなら最初の空のマスを指し、そうでなければ何も指さない。
export function initialShotInput(
  state: Pick<RoundState, "distances" | "shots">,
  inProgress: boolean,
): ShotInputState {
  return {
    pointer: inProgress ? firstEmptyCell(state.distances, state.shots) : null,
    chosen: undefined,
    undoStack: [],
    redoStack: [],
    moves: 0,
  };
}

// 選択している射手の番号。選んだ番号、無ければ操作する利用者が所有者として持つ番号、どちらも無ければ1。
function selectedShooterNumber(
  owners: readonly RoundOwner[],
  userId: string | null,
  chosen: number | undefined,
): number {
  const own = owners.find((o) => o.user_id === userId);
  return chosen ?? own?.shooter_number ?? 1;
}

// 指しているマスの矢。何も指していないときと、空のマスでは無い。
function pointedShot(
  input: ShotInputState,
  shots: readonly Shot[],
): Shot | undefined {
  return input.pointer ? shotAt(shots, input.pointer) : undefined;
}

// 指しているマスに書く射手の番号。矢のあるマスはその矢の番号、空のマスと何も指していないときは選択している番号である。
export function currentShooter(
  input: ShotInputState,
  ctx: Pick<ShotInputContext, "state" | "userId">,
): number {
  return (
    pointedShot(input, ctx.state.shots)?.shooter_number ??
    selectedShooterNumber(ctx.state.owners, ctx.userId, input.chosen)
  );
}

// 書き込みを戻す・進むの列へ積み、進むの列を捨てる。
function recorded(
  input: ShotInputState,
  entry: HistoryEntry,
): Pick<ShotInputState, "undoStack" | "redoStack"> {
  return { undoStack: [...input.undoStack, entry], redoStack: [] };
}

// 書き込みの後に指すマスを移す。選んだ射手は変えない。
function moveTo(input: ShotInputState, pointer: Pointer): ShotInputState {
  return { ...input, pointer, moves: input.moves + 1 };
}

// 指しているマスへ点数と着弾位置を書き、同じ距離の次のマスを指す。距離の最後のマスの後は、何も指さない。何も指していなければ何もしない。
// テンキーの書き込みは、常に着弾位置の無い矢を書く(マスの矢と同じ点数でも、着弾位置を消す)。
export function scoreShot(
  input: ShotInputState,
  ctx: ShotInputContext,
  shot: Omit<ShotValue, "shooterNumber">,
): ShotInputState {
  const cell = input.pointer;
  if (!cell) return input;
  const after: ShotValue = {
    ...shot,
    shooterNumber: currentShooter(input, ctx),
  };
  const { state, before } = ctx.setShot(cell, after);
  return moveTo(
    { ...input, ...recorded(input, { cell, before, after }) },
    adjacentCell(state.distances, cell, 1),
  );
}

// 指しているマスの矢を消し、同じ距離の前のマスを指す。距離の最初のマスでは、指したままにする。空のマスでは何も書かずに移る。何も指していなければ何もしない。
export function clearShot(
  input: ShotInputState,
  ctx: ShotInputContext,
): ShotInputState {
  const cell = input.pointer;
  if (!cell) return input;
  let cleared = input;
  if (pointedShot(input, ctx.state.shots)) {
    const { before } = ctx.setShot(cell, null);
    cleared = { ...input, ...recorded(input, { cell, before, after: null }) };
  }
  return moveTo(cleared, adjacentCell(ctx.state.distances, cell, -1) ?? cell);
}

// 戻す・進むの書き込みで、そのマスを書き、そのマスを指す。矢のある値なら、選択をその番号にする。
function replay(
  input: ShotInputState,
  ctx: ShotInputContext,
  entry: HistoryEntry,
  value: ShotValue | null,
): Pick<ShotInputState, "pointer" | "chosen" | "moves"> {
  ctx.setShot(entry.cell, value);
  return {
    pointer: entry.cell,
    chosen: value ? value.shooterNumber : input.chosen,
    moves: input.moves + 1,
  };
}

// 直近の書き込みを戻す。列が空なら何もしない。
export function undoShot(
  input: ShotInputState,
  ctx: ShotInputContext,
): ShotInputState {
  const entry = input.undoStack.at(-1);
  if (!entry) return input;
  return {
    ...input,
    ...replay(input, ctx, entry, entry.before),
    undoStack: input.undoStack.slice(0, -1),
    redoStack: [...input.redoStack, entry],
  };
}

// 直近に戻した書き込みを進む。列が空なら何もしない。
export function redoShot(
  input: ShotInputState,
  ctx: ShotInputContext,
): ShotInputState {
  const entry = input.redoStack.at(-1);
  if (!entry) return input;
  return {
    ...input,
    ...replay(input, ctx, entry, entry.after),
    undoStack: [...input.undoStack, entry],
    redoStack: input.redoStack.slice(0, -1),
  };
}

// マスを選ぶ。矢のあるマスなら、選択をそのマスの番号にする。空のマスでは選択を変えない。
export function selectCell(
  input: ShotInputState,
  ctx: Pick<ShotInputContext, "state">,
  cell: ShotCell,
): ShotInputState {
  const shot = shotAt(ctx.state.shots, cell);
  return {
    ...input,
    pointer: cell,
    chosen: shot ? shot.shooter_number : input.chosen,
    moves: input.moves + 1,
  };
}

// 選択の射手を変える。矢のあるマスを指していて射手が違うときは、点数を変えずにその矢を選んだ射手の矢にする(戻す・進むの対象)。
export function changeShooter(
  input: ShotInputState,
  ctx: ShotInputContext,
  shooterNumber: number,
): ShotInputState {
  const chosen = { ...input, chosen: shooterNumber };
  const cell = input.pointer;
  const before = cell ? shotValueAt(ctx.state.shots, cell) : null;
  if (!cell || !before || before.shooterNumber === shooterNumber) return chosen;
  const after = { ...before, shooterNumber };
  ctx.setShot(cell, after);
  return { ...chosen, ...recorded(input, { cell, before, after }) };
}

// テンキーを格納する(何も指さなくする)。
export function closeKeypad(input: ShotInputState): ShotInputState {
  return { ...input, pointer: null };
}

// 距離の構成の変更・削除で、その距離のマスへの書き込みを、戻す・進むの列から捨てる。
export function discardDistance(
  input: ShotInputState,
  distanceId: string,
): ShotInputState {
  const keep = (entry: HistoryEntry) => entry.cell.distanceId !== distanceId;
  return {
    ...input,
    undoStack: input.undoStack.filter(keep),
    redoStack: input.redoStack.filter(keep),
  };
}

// 指しているマスを、今の構成に合わせる。変わらなければ同じ値を返す。
export function reconcileInput(
  input: ShotInputState,
  distances: readonly Distance[],
): ShotInputState {
  const pointer = reconcilePointer(distances, input.pointer);
  return pointer === input.pointer ? input : { ...input, pointer };
}
