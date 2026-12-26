// 詳細の画面の編集の細部(フィールドの距離、的の選択、設定の種別・弓種、確認の取り消し)と、テンキーの高さの追従、サーバーの描画。
import { act, screen, waitFor, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { AppLinkTestProvider } from "@/shell/app-link-test-helpers";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { RoundRecordsProvider } from "../ledger";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  createRecordsHarness,
  startRecords,
  USER,
} from "../ledger/round-records-test-helpers";
import { type Reference, ReferenceProvider } from "../reference";
import { DISTANCE_LIMITS } from "../rules";
import { seedTargetFace } from "../rules/target-face-test-helpers";
import { RoundDetailScreen } from "./round-detail-screen";
import { ScorecardProvider } from "./scorecard-context";
import {
  CREATED_ROUND_ID,
  createRound,
  renderScorecard,
  roundPathOf,
} from "./scorecard-render-test-helpers";

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));

const t = translatorFor("rounds");

let viewport: FakeViewport;

beforeEach(() => {
  resetIndexedDb();
  viewport = installFakeViewport();
  Element.prototype.scrollBy = vi.fn();
});

afterEach(() => {
  viewport.restore();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

async function openCreated(
  prepare: NonNullable<
    Parameters<typeof renderScorecard>[0]
  >["prepare"] = createRound,
) {
  const view = await renderScorecard({
    path: roundPathOf(CREATED_ROUND_ID),
    prepare,
  });
  await screen.findByTestId("shot-cell-1-1-1");
  return view;
}

function shownState(view: Awaited<ReturnType<typeof openCreated>>) {
  const round = view.records.round(CREATED_ROUND_ID);
  if (round.kind !== "shown") throw new Error(round.kind);
  return round.state;
}

// 開いてから積んだ設定の保存の変更。
async function queuedRoundChanges(
  view: Awaited<ReturnType<typeof openCreated>>,
) {
  await view.records.settled();
  const stored = (await view.ledger.storage.load(USER)).get(CREATED_ROUND_ID);
  return (stored?.entries ?? []).flatMap(({ operation }) =>
    operation.type === "round.updated" ? [operation.changes] : [],
  );
}

async function choose(
  user: Awaited<ReturnType<typeof openCreated>>["user"],
  testId: string,
  label: string,
) {
  await user.click(screen.getByTestId(testId));
  await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeNull());
  await user.click(
    within(screen.getByRole("listbox")).getByRole("option", { name: label }),
  );
}

describe("距離の編集の細部", () => {
  it("フィールドの距離はMarked/Unmarkedを選べ、保存すると変える", async () => {
    // Given
    const view = await openCreated((ledger) => {
      const roundId = createRound(ledger);
      ledger.records.changeConfig(roundId, { format: "field" });
    });
    await view.user.click(screen.getByTestId("distance-config-toggle-1"));

    // When
    await choose(view.user, "distance-config-marked-1", t("distanceUnmarked"));
    await view.user.click(screen.getByTestId("distance-config-save-1"));

    // Then
    expect(shownState(view).distances[0].is_marked).toBe(false);
  });

  it("矢の無い距離は的を選び直せ、保存すると的を変える", async () => {
    // Given
    const view = await openCreated();
    await view.user.click(screen.getByTestId("distance-config-toggle-1"));
    const a2 = seedTargetFace("A2");

    // When
    await view.user.click(
      await screen.findByTestId("target-face-picker-trigger"),
    );
    await view.user.click(
      await screen.findByTestId(`target-face-option-${a2.id}`),
    );
    await view.user.click(screen.getByTestId("distance-config-save-1"));

    // Then
    expect(shownState(view).distances[0].target_face_id).toBe(a2.id);
  });

  it("上限を超える値は、上限を示す", async () => {
    // Given
    const view = await openCreated();
    await view.user.click(screen.getByTestId("distance-config-toggle-1"));
    const arrows = await screen.findByTestId("distance-config-arrows-1");

    // When
    await view.user.clear(arrows);
    await view.user.type(arrows, "999");
    await view.user.click(screen.getByTestId("distance-config-save-1"));

    // Then
    expect(
      screen.queryAllByText(
        t("distanceConfigError.tooLarge", {
          max: String(DISTANCE_LIMITS.arrowsPerEnd),
        }),
      ),
    ).toHaveLength(1);
  });
});

describe("ラウンドの設定の細部", () => {
  it.each([
    [
      "種別",
      "round-config-format",
      "formatOption.indoor",
      { format: "indoor" },
    ],
    [
      "弓種",
      "round-config-bow-type",
      "bowTypeOption.compound",
      { bowType: "compound" },
    ],
    [
      "区分",
      "round-config-category",
      "categoryOption.match",
      { category: "match" },
    ],
    ["天気", "round-config-weather", "weatherOption.rain", { weather: "rain" }],
    ["風", "round-config-wind", "windOption.strong", { wind: "strong" }],
  ] as const)("%sを変えて保存する", async (_label, testId, option, changed) => {
    // Given
    const view = await openCreated();
    await view.user.click(screen.getByTestId("round-config-summary"));

    // When
    await choose(view.user, testId, t(option));
    await view.user.click(screen.getByTestId("round-config-save"));

    // Then
    expect(shownState(view).roundConfig).toMatchObject(changed);
  });

  it("天気が設定済みのラウンドで「未設定」を選んで保存すると、天気が未設定になり、設定の保存の変更は天気のキーをnullで持つ", async () => {
    // Given
    const view = await openCreated((ledger) => {
      const roundId = createRound(ledger);
      ledger.records.changeConfig(roundId, { weather: "rain" });
    });
    view.ledger.connectivity.goOffline();
    await view.user.click(screen.getByTestId("round-config-summary"));

    // When
    await choose(view.user, "round-config-weather", t("optionUnset"));
    await view.user.click(screen.getByTestId("round-config-save"));

    // Then
    expect(shownState(view).roundConfig.weather).toBeNull();
    expect(screen.getByTestId("round-config-summary")).not.toHaveTextContent(
      t("weatherOption.rain"),
    );
    expect((await queuedRoundChanges(view)).at(-1)).toStrictEqual({
      weather: null,
    });
  });

  it("天気と風が未設定のラウンドで実施日だけを変えて保存すると、設定の保存の変更は実施日のキーだけを持つ", async () => {
    // Given
    const view = await openCreated();
    view.ledger.connectivity.goOffline();
    await view.user.click(screen.getByTestId("round-config-summary"));

    // When
    const date = await screen.findByTestId("round-config-date");
    await view.user.clear(date);
    await view.user.type(date, "2026-12-01");
    await view.user.click(screen.getByTestId("round-config-save"));

    // Then
    expect(await queuedRoundChanges(view)).toStrictEqual([
      { roundDate: "2026-12-01" },
    ]);
  });

  it("Unmarkedの距離が残るフィールドは、フィールド以外へ変えられない", async () => {
    // Given
    const view = await openCreated((ledger) => {
      const roundId = createRound(ledger);
      ledger.records.changeConfig(roundId, { format: "field" });
      const round = ledger.records.round(roundId);
      if (round.kind !== "shown") return;
      ledger.records.changeDistance(roundId, round.state.distances[0].id, {
        isMarked: false,
      });
    });
    await view.user.click(screen.getByTestId("round-config-summary"));

    // When
    await choose(view.user, "round-config-format", t("formatOption.outdoor"));
    await view.user.click(screen.getByTestId("round-config-save"));

    // Then
    expect(
      screen.getByText(t("roundConfigError.unmarkedDistances")),
    ).toBeInTheDocument();
    expect(shownState(view).roundConfig.format).toBe("field");
  });
});

describe("テンキーの高さと追従", () => {
  // 大きさの変化を知らせるResizeObserverを差し込み、開いた画面で高さ300pxの変化を知らせる。
  async function resizeTo300() {
    const observers: ((
      entries: { contentRect: { height: number } }[],
    ) => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(
          callback: (entries: { contentRect: { height: number } }[]) => void,
        ) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    await openCreated();
    const scrollBy = vi.mocked(Element.prototype.scrollBy);
    scrollBy.mockClear();
    act(() => {
      for (const notify of observers)
        notify([{ contentRect: { height: 300 } }]);
    });
    return scrollBy;
  }

  it("テンキーの高さを測って下端の枠の高さにする", async () => {
    // Given

    // When
    await resizeTo300();

    // Then
    expect(screen.getByTestId("bottom-frame")).toHaveStyle({
      minHeight: "300px",
    });
  });

  it("領域の大きさが変わると、指す行へ追従する", async () => {
    // Given

    // When
    const scrollBy = await resizeTo300();

    // Then
    expect(scrollBy).toHaveBeenCalled();
  });

  it("何も指していなければ、領域の大きさが変わっても動かさない", async () => {
    // Given
    const observers: ((entries: never[]) => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: (entries: never[]) => void) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    const view = await openCreated();
    await view.user.click(screen.getByTestId("keypad-toggle"));
    const scrollBy = vi.mocked(Element.prototype.scrollBy);
    scrollBy.mockClear();

    // When
    act(() => {
      for (const notify of observers) notify([]);
    });

    // Then
    expect(scrollBy).not.toHaveBeenCalled();
  });
});

describe("スクロールの細部", () => {
  it("距離を足して内容が伸びても、指す行へスクロールし直さない", async () => {
    // Given
    const view = await openCreated();
    const scrollBy = vi.mocked(Element.prototype.scrollBy);
    scrollBy.mockClear();

    // When
    await view.user.click(screen.getByTestId("add-distance-button"));
    await screen.findByTestId("shot-cell-2-1-1");

    // Then
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("指すマスとテンキーの高さが変わらないまま描き直されても、スクロールし直さない", async () => {
    // Given
    const view = await openCreated();
    const scrollBy = vi.mocked(Element.prototype.scrollBy);
    const before = scrollBy.mock.calls.length;

    // When
    view.navigate(roundPathOf(CREATED_ROUND_ID));

    // Then
    expect(scrollBy.mock.calls.length).toBe(before);
  });
});

describe("サーバーの描画", () => {
  it("端末に記録があるラウンドの経路でも、戻るの枠だけを描く", async () => {
    // Given
    const ledger = createRecordsHarness({ uuidShapedIds: true });
    await startRecords(ledger.records);
    createRound(ledger);
    window.history.replaceState(null, "", roundPathOf(CREATED_ROUND_ID));

    // When
    const html = renderToString(
      <IntlTestProvider>
        <AppLinkTestProvider>
          <RoundRecordsProvider records={ledger.records}>
            <ReferenceProvider
              reference={
                { targetFaces: { fetch: vi.fn() } } as unknown as Reference
              }
            >
              <ScorecardProvider
                deps={{
                  navigation: createFakePageNavigation().pageNavigation,
                  whenOnline: () => () => {},
                }}
              >
                <RoundDetailScreen />
              </ScorecardProvider>
            </ReferenceProvider>
          </RoundRecordsProvider>
        </AppLinkTestProvider>
      </IntlTestProvider>,
    );

    // Then
    expect(html).toContain(`aria-label="${t("back")}"`);
    expect(html).not.toContain(`data-testid="shot-cell-1-1-1"`);
    expect(html).not.toContain(t("detailNotFound"));
  });
});
