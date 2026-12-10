import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { RoundRecordsProvider } from "../ledger";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  createRecordsHarness,
  flush,
  USER,
} from "../ledger/round-records-test-helpers";
import { MembershipProvider, useMembership } from "./membership-context";
import { createFakeMembership } from "./membership-test-helpers";
import { useOwnerName } from "./use-owner-name";

const t = translatorFor("rounds");

beforeEach(async () => {
  await resetIndexedDb();
});

describe("MembershipProvider", () => {
  it("提供した所有者の操作を、子孫のuseMembershipが返す", () => {
    // Given
    const membership = createFakeMembership();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MembershipProvider membership={membership}>
        {children}
      </MembershipProvider>
    );

    // When
    const { result } = renderHook(() => useMembership(), { wrapper });

    // Then
    expect(result.current).toBe(membership);
  });

  it("提供が無いとき、useMembershipは投げる", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const call = () => renderHook(() => useMembership());

    // Then
    expect(call).toThrow("MembershipProvider がありません。");
  });
});

describe("useOwnerName", () => {
  it.each([
    [
      "名前を持つ所有者は、その名前",
      { user_id: "user-2", shooter_number: null, name: "佐藤" },
      "佐藤",
    ],
    [
      "名前を持たない本人は、「自分」",
      { user_id: USER, shooter_number: 1, name: null },
      t("selfName"),
    ],
    [
      "名前を持たないほかの所有者は、空",
      { user_id: "user-9", shooter_number: null, name: null },
      "",
    ],
    ["所有者が無ければ、空", undefined, ""],
  ])("%sを表示する", async (_case, owner, expected) => {
    // Given
    const ledger = createRecordsHarness();
    ledger.records.start(USER);
    await flush();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <IntlTestProvider>
        <RoundRecordsProvider records={ledger.records}>
          {children}
        </RoundRecordsProvider>
      </IntlTestProvider>
    );

    // When
    const { result } = renderHook(() => useOwnerName(), { wrapper });

    // Then
    expect(result.current(owner)).toBe(expected);
  });
});
