// 画面の1つの操作の場所(ボタン、ダイアログ)の、通信が要る操作の重なりと、離れた後の結果の扱い。
// 結果が出る前の同じ場所の操作は、重ねて送らない(連打しても送るのは1回)。画面を離れた後に届いた結果は、表示にも移動にも使わない。
// 画面の寿命ごとに1つ作り、画面を離れるときに`leave`を呼ぶ。実行中かの判定は同期で行うので、描画を待たずに続けて押されても重ならない。
// 離れた後でも行う動き(サインアウトと退会の完了での移動)は、この扱いの外で、呼ぶ側が持つ。

type Gated<R> =
  | { status: "done"; result: R }
  // 前の操作が実行中のため、送らなかった。
  | { status: "busy" }
  // 画面を離れた後のため、結果を使わない(離れた後に呼ばれたときは送らない)。
  | { status: "left" };

export type OperationGate = {
  // 実行中でなく、離れていなければ、sendを始めて結果を返す。sendが拒否すれば、実行中を解いて拒否を伝える。
  run<R>(send: () => Promise<R>): Promise<Gated<R>>;
  busy(): boolean;
  leave(): void;
};

export function createOperationGate(): OperationGate {
  let running = false;
  let left = false;
  return {
    async run(send) {
      if (left) return { status: "left" };
      if (running) return { status: "busy" };
      running = true;
      try {
        const result = await send();
        return left ? { status: "left" } : { status: "done", result };
      } finally {
        running = false;
      }
    },
    busy: () => running,
    leave() {
      left = true;
    },
  };
}
