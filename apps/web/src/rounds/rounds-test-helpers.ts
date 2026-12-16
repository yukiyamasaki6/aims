import { partsOf, type Rounds } from "./rounds";

// 端末で入力中のラウンドを1つ作り、そのIDを返す(他の機能のテストが、端末の入力中の一覧を作る)。
export function startLocalRound(rounds: Rounds, roundDate: string): string {
  return partsOf(rounds).records.create({ preset: null, roundDate }).roundId;
}
