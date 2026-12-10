// 所有者の操作のサーバーの関数の呼び出しと、応答の読み方。
// 拒否(権限が無い、相手が同じチームでない)は、失敗にせず、効かなかった結果(`applied: false`)として返す。
import type {
  DatabaseGateway,
  DbResponse,
  DbSchemaOf,
  FunctionsOf,
  QueryOutcome,
} from "@/server";
import { failureOfResponses } from "@/server";
import type { MemberWrite } from "./member-outcome";

type SetOwnerNumber = FunctionsOf<"rounds">["set_round_owner_number"];

// 番号を外すとき、SQLは`p_shooter_number`にnullを受け付けるが、生成した型は数値で出す。
type MemberFunctions = {
  set_round_owner_number: Omit<SetOwnerNumber, "Args"> & {
    Args: Omit<SetOwnerNumber["Args"], "p_shooter_number"> & {
      p_shooter_number: number | null;
    };
  };
};

// 所有者の操作が使う接続。`createDatabase<"rounds">()`の接続をそのまま渡せる。
export type MembershipDatabase = Pick<
  DatabaseGateway<DbSchemaOf<"rounds", MemberFunctions>>,
  "rpc"
>;

// 認可の拒否(PT403)と、相手が同じチームでない拒否(PT409、round_owner_not_teammate)。
function isForbidden({ error }: DbResponse): boolean {
  return (
    error?.code === "PT403" ||
    (error?.code === "PT409" && error.message === "round_owner_not_teammate")
  );
}

function writeOutcomeOf(response: DbResponse): QueryOutcome<MemberWrite> {
  if (isForbidden(response)) {
    return { status: "ok", data: { applied: false, reason: "FORBIDDEN" } };
  }
  return (
    failureOfResponses([response]) ?? {
      status: "ok",
      data: response.data as MemberWrite,
    }
  );
}

export function createMemberQueries(database: MembershipDatabase) {
  return {
    async addOwner(roundId: string, userId: string) {
      return writeOutcomeOf(
        await database.rpc("add_round_owner", {
          p_round_id: roundId,
          p_user_id: userId,
        }),
      );
    },
    // 呼び出し元が加えた所有者の追加を取り消す。取り消せるかは、サーバーがその時点で判定する。
    async cancelAddition(roundId: string, userId: string) {
      return writeOutcomeOf(
        await database.rpc("cancel_round_owner_addition", {
          p_round_id: roundId,
          p_user_id: userId,
        }),
      );
    },
    // `shooterNumber`がnullなら番号を外す。
    async setNumber(
      roundId: string,
      userId: string,
      shooterNumber: number | null,
    ) {
      return writeOutcomeOf(
        await database.rpc("set_round_owner_number", {
          p_round_id: roundId,
          p_user_id: userId,
          p_shooter_number: shooterNumber,
        }),
      );
    },
    // 呼び出し元がラウンドの所有者から外れる。
    async leave(roundId: string) {
      return writeOutcomeOf(
        await database.rpc("leave_round", { p_round_id: roundId }),
      );
    },
    // 呼び出し元が今、追加を取り消せる所有者のID。
    async cancellableOwnerIds(
      roundId: string,
    ): Promise<QueryOutcome<string[]>> {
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
  };
}
