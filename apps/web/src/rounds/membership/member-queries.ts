// 所有者と共有コードの問い合わせを送り、DBの応答・拒否を内部の結果に写す。
import type { Tables } from "@/database-types";
import type { InviteCode, InviteMatch } from "@/invitation";
import type {
  DatabaseGateway,
  DbResponse,
  DbSchemaOf,
  FunctionsOf,
  QueryOutcome,
} from "@/server";
import { type DbRefusal, failureOfResponses, isRefusal } from "@/server";
import type { MemberWrite } from "./member-outcome";

type SetOwnerNumber = FunctionsOf<"rounds">["set_round_owner_number"];
type IssueInviteCode = FunctionsOf<"rounds">["issue_round_invite_code"];

// SQLは番号を外すnullを受け付けるが、生成型では数値だけになるため引数を補う。発行は、有効期間の型を呼び出し側(無期限を選べる招待のダイアログ)の型に合わせて補う(ラウンドの選択肢に無期限は無く、DBは列の制約でnullを拒否する)。
type MemberFunctions = {
  issue_round_invite_code: Omit<IssueInviteCode, "Args"> & {
    Args: Omit<IssueInviteCode["Args"], "p_valid_seconds"> & {
      p_valid_seconds: number | null;
    };
  };
  set_round_owner_number: Omit<SetOwnerNumber, "Args"> & {
    Args: Omit<SetOwnerNumber["Args"], "p_shooter_number"> & {
      p_shooter_number: number | null;
    };
  };
};

// roundsの接続から、所有者とコードの操作に使う部分。
export type MembershipDatabase = Pick<
  DatabaseGateway<DbSchemaOf<"rounds", MemberFunctions>>,
  "rpc"
>;
// 招待コードに一致するラウンドが無い拒否。
const NO_MATCH: DbRefusal = {
  code: "PT409",
  raised: "round_invite_code_unmatched",
};

// 招待の先のラウンドの、参加の前に示す内容。
export type RoundInvitation = {
  name: string;
  date: string;
  ownerNames: string[];
};

// 発行の応答(コードと期限の1行)から、発行したコードを読む。
function issuedOf(data: unknown): InviteCode {
  const [row] = data as Pick<Tables<"round_invites">, "code" | "expires_at">[];
  return { code: row.code, expiresAt: row.expires_at };
}

// 招待コードを使う呼び出しの応答を結果に写す。
function matchOf<T>(
  response: DbResponse,
  read: (data: unknown) => T,
): QueryOutcome<InviteMatch<T>> {
  if (isRefusal(response, NO_MATCH))
    return { status: "ok", data: { matched: false } };
  return (
    failureOfResponses([response]) ?? {
      status: "ok",
      data: { matched: true, value: read(response.data) },
    }
  );
}

// 認可の拒否は通信失敗ではなく、効かなかった結果として返す。
function writeOutcomeOf<T>(response: DbResponse): QueryOutcome<T> {
  if (response.error?.code === "PT403") {
    return { status: "ok", data: { applied: false, reason: "FORBIDDEN" } as T };
  }
  return (
    failureOfResponses([response]) ?? { status: "ok", data: response.data as T }
  );
}

export function createMemberQueries(database: MembershipDatabase) {
  return {
    // 発行したコードと期限を返す。主キーの違反(先に発行されていた)を含め、発行の失敗は全て失敗にする。
    async issueCode(
      roundId: string,
      seconds: number | null,
    ): Promise<QueryOutcome<InviteCode>> {
      const response = await database.rpc("issue_round_invite_code", {
        p_round_id: roundId,
        p_valid_seconds: seconds,
      });
      return (
        failureOfResponses([response]) ?? {
          status: "ok",
          data: issuedOf(response.data),
        }
      );
    },
    async deleteCode(roundId: string): Promise<QueryOutcome<null>> {
      const response = await database.rpc("delete_round_invite_code", {
        p_round_id: roundId,
      });
      return failureOfResponses([response]) ?? { status: "ok", data: null };
    },
    async lookup(code: string) {
      const response = await database.rpc("lookup_round_invite", {
        p_invite_code: code,
      });
      return matchOf(response, (data): RoundInvitation => {
        const [row] =
          data as FunctionsOf<"rounds">["lookup_round_invite"]["Returns"];
        return { name: row.name, date: row.date, ownerNames: row.owner_names };
      });
    },
    async join(code: string) {
      const response = await database.rpc("join_round", {
        p_invite_code: code,
      });
      return matchOf(response, (data) => data as string);
    },
    // nullは番号を外す指定。
    async setNumber(
      roundId: string,
      userId: string,
      shooterNumber: number | null,
    ) {
      return writeOutcomeOf<MemberWrite>(
        await database.rpc("set_round_owner_number", {
          p_round_id: roundId,
          p_user_id: userId,
          p_shooter_number: shooterNumber,
        }),
      );
    },
    async leave(roundId: string) {
      return writeOutcomeOf<MemberWrite>(
        await database.rpc("leave_round", { p_round_id: roundId }),
      );
    },
    // 記録を複製して外れる。成功の応答は新しいラウンドのID。
    async split(roundId: string) {
      const response = await database.rpc("split_round", {
        p_round_id: roundId,
      });
      return writeOutcomeOf<MemberWrite>(
        response.error
          ? response
          : {
              ...response,
              data: { applied: true, newRoundId: response.data as string },
            },
      );
    },
  };
}
