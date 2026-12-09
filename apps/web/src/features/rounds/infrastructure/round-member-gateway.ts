import type {
  DatabaseGateway,
  DbResponse,
} from "@/lib/supabase/contract/database";
import { failureOfResponses } from "@/shared/fetching/db-response-outcome";
import type { QueryOutcome } from "@/shared/fetching/fetch-result";
import type { RoundMemberGateway } from "../application/round-member-commands";
import type { RoundMemberWrite } from "../domain/round-members";
import type { RoundsDbSchema } from "./rounds-db-schema";

// 認可の拒否(PT403)と、相手が同じチームでない拒否(PT409、round_owner_not_teammate)。失敗にせず、効かなかった結果の1つとして返す。
function isForbidden({ error }: DbResponse) {
  return (
    error?.code === "PT403" ||
    (error?.code === "PT409" && error.message === "round_owner_not_teammate")
  );
}

function writeOutcomeOf(response: DbResponse): QueryOutcome<RoundMemberWrite> {
  if (isForbidden(response)) {
    return { status: "ok", data: { applied: false, reason: "FORBIDDEN" } };
  }
  return (
    failureOfResponses([response]) ?? {
      status: "ok",
      data: response.data as RoundMemberWrite,
    }
  );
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
      return writeOutcomeOf(
        await database.rpc("leave_round", { p_round_id: roundId }),
      );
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
