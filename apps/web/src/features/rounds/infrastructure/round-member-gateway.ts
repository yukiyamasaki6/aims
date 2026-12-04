import type {
  DatabaseGateway,
  DbResponse,
} from "@/lib/supabase/contract/database";
import type { RoundMemberGateway } from "../application/round-member-commands";
import type { QueryOutcome } from "../domain/query-outcome";
import type {
  RoundMemberRejection,
  RoundMemberWrite,
} from "../domain/round-members";
import { failureOfResponses } from "./db-response-outcome";
import type { RoundsDbSchema } from "./rounds-db-schema";

// 認可の拒否(権限が無い、同じチームでない相手)。失敗にせず、効かなかった結果の1つとして返す。
const FORBIDDEN_CODE = "PT403";

// ラウンドに所有者がいなくなる拒否(check_violation)。抜ける操作で起きるのはこれだけ。
const SOLE_OWNER_CODE = "23514";

const REASONS: readonly RoundMemberRejection[] = [
  "MISSING",
  "DISABLED",
  "NOT_OWNER",
  "NOT_ADDER",
  "EXPIRED",
];

// RPCの戻りのjsonb(`{ applied, reason }`)を結果に写す。形が不正なときは失敗にする。
function writeOf(data: unknown): QueryOutcome<RoundMemberWrite> {
  const { applied, reason } = (data ?? {}) as {
    applied?: unknown;
    reason?: unknown;
  };
  if (applied === true) return { status: "ok", data: { applied: true } };
  const rejection = REASONS.find((r) => r === reason);
  if (applied !== false || rejection === undefined) return { status: "failed" };
  return {
    status: "ok",
    data: { applied: false, reason: rejection },
  };
}

function writeOutcomeOf(response: DbResponse): QueryOutcome<RoundMemberWrite> {
  if (response.error?.code === FORBIDDEN_CODE) {
    return { status: "ok", data: { applied: false, reason: "FORBIDDEN" } };
  }
  return failureOfResponses([response]) ?? writeOf(response.data);
}

export function createRoundMemberGateway(
  database: DatabaseGateway<RoundsDbSchema>,
): RoundMemberGateway {
  return {
    async addOwner(roundId, userId) {
      return writeOutcomeOf(
        await database.rpc("add_round_owner", {
          p_round_id: roundId,
          p_user_id: userId,
        }),
      );
    },
    async cancellableOwnerIds(roundId) {
      const response = await database.rpc("cancellable_round_owner_ids", {
        p_round_id: roundId,
      });
      return (
        failureOfResponses([response]) ?? {
          status: "ok",
          data: response.data as string[],
        }
      );
    },
    async cancelAddition(roundId, userId) {
      return writeOutcomeOf(
        await database.rpc("cancel_round_owner_addition", {
          p_round_id: roundId,
          p_user_id: userId,
        }),
      );
    },
    async leave(roundId) {
      const response = await database.rpc("leave_round", {
        p_round_id: roundId,
      });
      if (response.error?.code === SOLE_OWNER_CODE) {
        return {
          status: "ok",
          data: { applied: false, reason: "SOLE_OWNER" },
        };
      }
      return writeOutcomeOf(response);
    },
    async setNumber(roundId, userId, shooterNumber) {
      return writeOutcomeOf(
        await database.rpc("set_round_owner_number", {
          p_round_id: roundId,
          p_user_id: userId,
          p_shooter_number: shooterNumber,
        }),
      );
    },
  };
}
