import { describe, expect, it, vi } from "vitest";
import type {
  DatabaseGateway,
  DbResponse,
} from "@/lib/supabase/contract/database";
import type { RoundMemberGateway } from "../application/round-member-commands";
import { createRoundMemberGateway } from "./round-member-gateway";
import type { RoundsDbSchema } from "./rounds-db-schema";

const ok = (data: unknown): DbResponse => ({ data, error: null, status: 200 });
const errored = (
  status: number,
  code?: string,
  message?: string,
): DbResponse => ({
  data: null,
  error: { code, message },
  status,
});

// 手続きの呼び出しを記録して、与えた応答を返すゲートウェイ。
function setup(response: DbResponse = ok({ applied: true, reason: null })) {
  const rpc = vi.fn(async (_name: string, _args: object) => response);
  const unused = async (): Promise<never> => {
    throw new Error("手続きの呼び出し以外は使わない");
  };
  const database = {
    select: unused,
    update: unused,
    delete: unused,
    rpc,
  } as unknown as DatabaseGateway<RoundsDbSchema>;
  return { gateway: createRoundMemberGateway(database), rpc };
}

type Call = (gateway: RoundMemberGateway) => Promise<unknown>;

const addOwner: Call = (g) => g.addOwner("round-1", "user-2");
const cancelAddition: Call = (g) => g.cancelAddition("round-1", "user-2");
const setNumber: Call = (g) => g.setNumber("round-1", "user-2", 3);
const leave: Call = (g) => g.leave("round-1");
const cancellable: Call = (g) => g.cancellableOwnerIds("round-1");

describe("createRoundMemberGateway", () => {
  it.each<[string, Call, object]>([
    [
      "add_round_owner",
      addOwner,
      { p_round_id: "round-1", p_user_id: "user-2" },
    ],
    [
      "cancel_round_owner_addition",
      cancelAddition,
      { p_round_id: "round-1", p_user_id: "user-2" },
    ],
    [
      "set_round_owner_number",
      setNumber,
      { p_round_id: "round-1", p_user_id: "user-2", p_shooter_number: 3 },
    ],
    [
      "set_round_owner_number",
      (g) => g.setNumber("round-1", "user-2", null),
      { p_round_id: "round-1", p_user_id: "user-2", p_shooter_number: null },
    ],
    ["leave_round", leave, { p_round_id: "round-1" }],
    ["cancellable_round_owner_ids", cancellable, { p_round_id: "round-1" }],
  ])("%sを、対応する引数で1回呼ぶ", async (name, call, args) => {
    // Given
    const { gateway, rpc } = setup();

    // When
    await call(gateway);

    // Then
    expect(rpc).toHaveBeenCalledExactlyOnceWith(name, args);
  });

  it.each<[string, Call]>([
    ["追加", addOwner],
    ["追加の取り消し", cancelAddition],
    ["番号の変更", setNumber],
    ["抜ける", leave],
  ])("%sの適用の応答を、そのまま結果にする", async (_name, call) => {
    // Given
    const { gateway } = setup();

    // When
    const outcome = await call(gateway);

    // Then
    expect(outcome).toEqual({
      status: "ok",
      data: { applied: true, reason: null },
    });
  });

  it.each(["MISSING", "DISABLED", "NOT_OWNER", "NOT_ADDER", "EXPIRED"])(
    "効かなかった理由%sを、その理由の結果にする",
    async (reason) => {
      // Given
      const { gateway } = setup(ok({ applied: false, reason }));

      // When
      const outcome = await cancelAddition(gateway);

      // Then
      expect(outcome).toEqual({
        status: "ok",
        data: { applied: false, reason },
      });
    },
  );

  it.each<[string, Call]>([
    ["追加", addOwner],
    ["追加の取り消し", cancelAddition],
    ["番号の変更", setNumber],
    ["抜ける", leave],
  ])(
    "%sのPT403は、権限が無いため効かなかった結果にする",
    async (_name, call) => {
      // Given
      const { gateway } = setup(errored(403, "PT403"));

      // When
      const outcome = await call(gateway);

      // Then
      expect(outcome).toEqual({
        status: "ok",
        data: { applied: false, reason: "FORBIDDEN" },
      });
    },
  );

  it("追加の、相手が同じチームでない拒否(PT409、round_owner_not_teammate)は、権限が無いため効かなかった結果にする", async () => {
    // Given
    const { gateway } = setup(
      errored(409, "PT409", "round_owner_not_teammate"),
    );

    // When
    const outcome = await addOwner(gateway);

    // Then
    expect(outcome).toEqual({
      status: "ok",
      data: { applied: false, reason: "FORBIDDEN" },
    });
  });

  it("追加の、文言の違うPT409は、失敗にする", async () => {
    // Given
    const { gateway } = setup(errored(409, "PT409", "other"));

    // When
    const outcome = await addOwner(gateway);

    // Then
    expect(outcome).toEqual({ status: "failed" });
  });

  it.each<[string, Call]>([
    ["抜ける", leave],
    ["番号の変更", setNumber],
  ])("%sの23514は、失敗にする", async (_name, call) => {
    // Given
    const { gateway } = setup(errored(400, "23514"));

    // When
    const outcome = await call(gateway);

    // Then
    expect(outcome).toEqual({ status: "failed" });
  });

  it.each<[string, Call]>([
    ["追加", addOwner],
    ["抜ける", leave],
    ["追加を取り消せる所有者の取得", cancellable],
  ])("%sが通信できなければ、通信の失敗にする", async (_name, call) => {
    // Given
    const { gateway } = setup(errored(0));

    // When
    const outcome = await call(gateway);

    // Then
    expect(outcome).toEqual({ status: "comm-failure" });
  });

  it("追加を取り消せる所有者のIDの配列を返す", async () => {
    // Given
    const { gateway } = setup(ok(["user-2", "user-3"]));

    // When
    const outcome = await cancellable(gateway);

    // Then
    expect(outcome).toEqual({ status: "ok", data: ["user-2", "user-3"] });
  });
});
