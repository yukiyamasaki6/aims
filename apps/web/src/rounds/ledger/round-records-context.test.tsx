import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetIndexedDb } from "./record-storage-test-helpers";
import type { RoundRecords } from "./round-records";
import {
  RoundRecordsProvider,
  useLocalList,
  useRoundRecords,
} from "./round-records-context";
import {
  createRecordsHarness,
  flush,
  USER,
} from "./round-records-test-helpers";

function wrapperOf(records: RoundRecords) {
  return ({ children }: { children: ReactNode }) => (
    <RoundRecordsProvider records={records}>{children}</RoundRecordsProvider>
  );
}

beforeEach(() => {
  resetIndexedDb();
});

describe("RoundRecordsProvider", () => {
  it("提供が無いとき、useRoundRecordsは投げる", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const call = () => renderHook(() => useRoundRecords());

    // Then
    expect(call).toThrow("RoundRecordsProvider がありません。");
  });
});

describe("useLocalList", () => {
  it("読み込みの前はnullで、記録が変わると描き直し、取得を始めない", async () => {
    // Given
    const harness = createRecordsHarness({ offline: true });
    const { result } = renderHook(() => useLocalList(), {
      wrapper: wrapperOf(harness.records),
    });
    const before = result.current;

    // When
    await act(async () => {
      harness.records.start(USER);
      await flush();
    });
    const loaded = result.current;
    act(() => {
      harness.records.create({ preset: null, roundDate: "2026-12-10" });
    });

    // Then
    expect(before).toBeNull();
    expect(loaded?.inProgress).toEqual([]);
    expect(result.current?.inProgress.map((round) => round.id)).toEqual([
      "id-2",
    ]);
    expect(harness.fetch.single.log).toEqual([]);
  });
});

describe("サーバーの描画", () => {
  it("端末の記録を読まず、nullで描く", () => {
    // Given
    const harness = createRecordsHarness();
    function Probe() {
      return <p>{String(useLocalList())}</p>;
    }

    // When
    const html = renderToString(
      <RoundRecordsProvider records={harness.records}>
        <Probe />
      </RoundRecordsProvider>,
    );

    // Then
    expect(html).toBe("<p>null</p>");
  });
});
