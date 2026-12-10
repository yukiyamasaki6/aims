// 同時に1回までの実行の門。一括の取得を同時に1回までにし、実行中に届いたきっかけは、完了後に1回だけやり直す。
export type FlightGate = {
  readonly running: boolean;
  readonly again: boolean;
};

export const IDLE_GATE: FlightGate = { running: false, again: false };

// きっかけが届いた。`run`が真なら、所有者が実行を始める。
export function beginFlight(gate: FlightGate): {
  gate: FlightGate;
  run: boolean;
} {
  if (gate.running) return { gate: { running: true, again: true }, run: false };
  return { gate: { running: true, again: false }, run: true };
}

// 実行が終わった。`again`が真なら、所有者がもう1度実行する(実行中のままである)。
export function endFlight(gate: FlightGate): {
  gate: FlightGate;
  again: boolean;
} {
  if (gate.again) return { gate: { running: true, again: false }, again: true };
  return { gate: IDLE_GATE, again: false };
}
