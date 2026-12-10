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
  useRoundView,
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
  it("提供した所有者を、子孫のuseRoundRecordsが返す", () => {
    // Given
    const { records } = createRecordsHarness();

    // When
    const { result } = renderHook(() => useRoundRecords(), {
      wrapper: wrapperOf(records),
    });

    // Then
    expect(result.current).toBe(records);
  });

  it("提供が無いとき、useRoundRecordsは投げる", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const call = () => renderHook(() => useRoundRecords());

    // Then
    expect(call).toThrow("RoundRecordsProvider がありません。");
  });
});

describe("useRoundView・useLocalList", () => {
  it("読み込みの前は読み込み中とnullで、記録が変わると描き直し、取得を始めない", async () => {
    // Given
    const harness = createRecordsHarness({ offline: true });
    const { result } = renderHook(
      () => ({ view: useRoundView("id-2"), list: useLocalList() }),
      { wrapper: wrapperOf(harness.records) },
    );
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
    expect(before).toEqual({ view: { kind: "loading" }, list: null });
    expect(loaded.view).toEqual({ kind: "unready", missing: "round" });
    expect(loaded.list?.inProgress).toEqual([]);
    expect(result.current.view.kind).toBe("shown");
    expect(result.current.list?.inProgress.map((round) => round.id)).toEqual([
      "id-2",
    ]);
    expect(harness.fetch.single.log).toEqual([]);
  });
});

describe("サーバーの描画", () => {
  it("端末の記録を読まず、読み込み中とnullで描く", () => {
    // Given
    const harness = createRecordsHarness();
    function Probe() {
      const view = useRoundView("round-1");
      const list = useLocalList();
      return <p>{`${view.kind}:${String(list)}`}</p>;
    }

    // When
    const html = renderToString(
      <RoundRecordsProvider records={harness.records}>
        <Probe />
      </RoundRecordsProvider>,
    );

    // Then
    expect(html).toBe("<p>loading:null</p>");
  });
});
