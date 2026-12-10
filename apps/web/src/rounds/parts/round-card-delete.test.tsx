import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { RoundRecordsProvider } from "../ledger";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  createRecordsHarness,
  flush,
  USER,
} from "../ledger/round-records-test-helpers";
import type { RoundListItem } from "./card-items";
import { roundListItem } from "./card-items-test-helpers";
import { useRoundCardDelete } from "./round-card-delete";
import { RoundCards } from "./round-cards";

const t = translatorFor("rounds");
const sharedText = translatorFor("shared");

beforeEach(async () => {
  await resetIndexedDb();
});

// カードと削除の確認を並べる画面。
function Screen({ rounds }: { rounds: RoundListItem[] }) {
  const { requestDelete, dialog } = useRoundCardDelete();
  return (
    <>
      <RoundCards
        rounds={rounds}
        origin="history"
        onDelete={requestDelete}
        onLeave={() => {}}
      />
      {dialog}
    </>
  );
}

async function renderScreen(round: RoundListItem) {
  const harness = createRecordsHarness();
  harness.records.start(USER);
  await flush();
  const user = userEvent.setup();
  render(
    <IntlTestProvider>
      <RoundRecordsProvider records={harness.records}>
        <Screen rounds={[round]} />
      </RoundRecordsProvider>
    </IntlTestProvider>,
  );
  await user.click(screen.getByTestId("round-menu-trigger"));
  await user.click(await screen.findByTestId("round-delete"));
  return { harness, user };
}

describe("useRoundCardDelete", () => {
  it("名前のあるラウンドの確認は、名前を引用する", async () => {
    // Given
    const round = roundListItem({ id: "round-history", name: "午前練習" });

    // When
    await renderScreen(round);

    // Then
    expect(
      await screen.findByText(
        t("roundDeleteConfirmNamed", { name: "午前練習" }),
      ),
    ).toBeInTheDocument();
  });

  it("名前の無いラウンドの確認は、名前を引用しない", async () => {
    // Given
    const round = roundListItem({ id: "round-history", name: "" });

    // When
    await renderScreen(round);

    // Then
    expect(
      await screen.findByText(t("roundDeleteConfirm")),
    ).toBeInTheDocument();
  });

  it("確認すると、ダイアログをすぐ閉じ、記録の持ち主の端末の一覧で削除済みになる", async () => {
    // Given
    const round = roundListItem({ id: "round-history" });
    const { harness, user } = await renderScreen(round);

    // When
    await user.click(await screen.findByTestId("confirm-dialog-confirm"));

    // Then
    expect(harness.records.list()?.deleted).toEqual(new Set(["round-history"]));
    expect(harness.records.round("round-history").kind).toBe("gone");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("やめると、確認を閉じ、削除しない", async () => {
    // Given
    const round = roundListItem({ id: "round-history" });
    const { harness, user } = await renderScreen(round);

    // When
    await user.click(
      await screen.findByRole("button", { name: sharedText("confirmCancel") }),
    );

    // Then
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(harness.records.list()?.deleted).toEqual(new Set());
  });
});
