import { describe, expect, it, vi } from "vitest";
import { roundUpdated } from "../domain/round-op-test-helpers";
import { roundStreamId } from "../domain/sync-events";
import {
  createOperationSending,
  type OpResult,
  type RoundTransport,
  type SendOutcome,
} from "./operation-sending";
import { createTestRoundHub } from "./round-record-test-helpers";

const STREAM = roundStreamId("round-1");
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const result = (overrides: Partial<OpResult> = {}): OpResult => ({
  applied: true,
  appliedFields: null,
  hasRejectedFields: false,
  ...overrides,
});

async function setup(outcome: SendOutcome | (() => Promise<SendOutcome>)) {
  const { hub, store } = createTestRoundHub();
  hub.start("user-1");
  await hub.ready();
  // 決まった結果を返すか投げる転送。共有の手動の転送は結果を待つだけで、投げる転送を作れない。
  const send = vi.fn(async () =>
    typeof outcome === "function" ? outcome() : outcome,
  );
  const transport: RoundTransport = { send };
  const sending = createOperationSending({ hub, transport });
  return { hub, store, sending, send };
}

const operation = (id: string) =>
  roundUpdated({ eventId: id, changes: { name: id } });
const entry = (id: string) => ({ eventId: id, operation: operation(id) });

describe("send", () => {
  it("渡した操作を転送し、成功したら確定を記録へ書き、効かなかったものが無いことを返す", async () => {
    // Given
    const tab = await setup({ ok: true, results: [result()] });
    await tab.hub.append(STREAM, operation("a"));

    // When
    const report = await tab.sending.send(STREAM, [entry("a")]);
    await flush();

    // Then
    expect(report).toEqual({ ok: true, diverged: false });
    expect(tab.send).toHaveBeenCalledExactlyOnceWith([
      { eventId: "a", operation: operation("a") },
    ]);
    expect(tab.hub.record(STREAM).items[0]).toMatchObject({
      confirmedFields: null,
    });
    expect(tab.store.rows[0].confirmedFields).toBeNull();
  });

  it("効かなかった操作は記録と保存先から外し、効かなかったものがあることを返す", async () => {
    // Given
    const tab = await setup({
      ok: true,
      results: [result({ applied: false })],
    });
    await tab.hub.append(STREAM, operation("a"));

    // When
    const report = await tab.sending.send(STREAM, [entry("a")]);
    await flush();

    // Then
    expect(report).toEqual({ ok: true, diverged: true });
    expect(tab.hub.record(STREAM).items).toEqual([]);
    expect(tab.store.rows).toEqual([]);
  });

  it("送信に失敗したら、失敗の種類を返し、記録を変えない", async () => {
    // Given
    const tab = await setup({
      ok: false,
      failure: { code: "XX000" },
    });
    await tab.hub.append(STREAM, operation("a"));

    // When
    const report = await tab.sending.send(STREAM, [entry("a")]);

    // Then
    expect(report).toEqual({
      ok: false,
      failure: { code: "XX000" },
    });
    expect(tab.hub.record(STREAM).items[0].confirmedFields).toBeUndefined();
  });

  it("転送が投げたら、そのまま投げ、記録を変えない", async () => {
    // Given
    const tab = await setup(async () => {
      throw new Error("接続できない");
    });
    await tab.hub.append(STREAM, operation("a"));

    // When
    const sending = tab.sending.send(STREAM, [entry("a")]);

    // Then
    await expect(sending).rejects.toThrow("接続できない");
    expect(tab.hub.record(STREAM).items[0].confirmedFields).toBeUndefined();
  });
});
