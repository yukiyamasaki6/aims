// 詳細の画面の編集の細部(フィールドの距離、的の選択、設定の種別・弓種、確認の取り消し)と、テンキーの高さの追従、サーバーの描画。
import { act, fireEvent, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { RoundRecordsProvider } from "../ledger";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import { createRecordsHarness } from "../ledger/round-records-test-helpers";
import { type Reference, ReferenceProvider } from "../reference";
import { seedTargetFace } from "../rules/target-face-test-helpers";
import { RoundDetailScreen } from "./round-detail-screen";
import { ScorecardProvider, useScorecardDeps } from "./scorecard-context";
import {
  CREATED_ROUND_ID,
  createRound,
  renderScorecard,
  roundPathOf,
} from "./scorecard-render-test-helpers";

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));
vi.mock("./round-path", () => ({
  roundIdOfPath: (pathname: string) =>
    /^\/rounds\/(id-\d+)$/.exec(pathname)?.[1] ?? null,
}));

const t = translatorFor("rounds");
const shared = translatorFor("shared");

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

async function choose(
  user: Awaited<ReturnType<typeof openCreated>>["user"],
  testId: string,
  label: string,
) {
  await user.click(screen.getByTestId(testId));
  await user.click(await screen.findByRole("option", { name: label }));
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

  it("上限を超える値は上限を示し、変えずに保存すると何も変えずに閉じる", async () => {
    // Given
    const view = await openCreated();
    await view.user.click(screen.getByTestId("distance-config-toggle-1"));
    const arrows = await screen.findByTestId("distance-config-arrows-1");

    // When
    await view.user.clear(arrows);
    await view.user.type(arrows, "999");
    await view.user.click(screen.getByTestId("distance-config-save-1"));
    const tooLarge = screen.queryAllByText(/以下の整数を入力してください。/);
    await view.user.clear(arrows);
    await view.user.type(arrows, "6");
    const before = shownState(view).distances[0];
    await view.user.click(screen.getByTestId("distance-config-save-1"));

    // Then
    expect(tooLarge).toHaveLength(1);
    expect(shownState(view).distances[0]).toBe(before);
    expect(
      screen.queryByTestId("distance-config-save-1"),
    ).not.toBeInTheDocument();
  });

  it("Escで閉じると保存しない", async () => {
    const view = await openCreated();
    await view.user.click(screen.getByTestId("distance-config-toggle-1"));
    await screen.findByTestId("distance-config-save-1");

    await view.user.keyboard("{Escape}");

    expect(
      screen.queryByTestId("distance-config-save-1"),
    ).not.toBeInTheDocument();
  });

  it("削除の確認を取り消すと、距離を残す", async () => {
    // Given
    const view = await openCreated();
    await view.user.click(screen.getByTestId("score-button-9"));
    await view.user.click(screen.getByTestId("distance-config-toggle-1"));
    await view.user.click(
      await screen.findByTestId("distance-config-delete-1"),
    );

    // When
    await view.user.click(
      await screen.findByRole("button", { name: shared("confirmCancel") }),
    );

    // Then
    expect(shownState(view).distances).toHaveLength(1);
  });
});

describe("ラウンドの設定の細部", () => {
  it("種別と弓種を変えて保存する", async () => {
    // Given
    const view = await openCreated();
    await view.user.click(screen.getByTestId("round-config-summary"));

    // When
    await choose(view.user, "round-config-format", t("formatOption.indoor"));
    await choose(
      view.user,
      "round-config-bow-type",
      t("bowTypeOption.compound"),
    );
    await view.user.click(screen.getByTestId("round-config-save"));

    // Then
    expect(shownState(view).roundConfig).toMatchObject({
      format: "indoor",
      bowType: "compound",
    });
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

  it("変えずに保存すると何も変えずに閉じる", async () => {
    const view = await openCreated();
    const before = shownState(view).roundConfig;
    await view.user.click(screen.getByTestId("round-config-summary"));

    await view.user.click(await screen.findByTestId("round-config-save"));

    expect(shownState(view).roundConfig).toBe(before);
    expect(screen.queryByTestId("round-config-save")).not.toBeInTheDocument();
  });
});

describe("ヘッダーの確認の取り消し", () => {
  it("削除の確認を取り消すと、削除せず移らない", async () => {
    // Given
    const view = await openCreated();

    // When
    await view.user.click(screen.getByTestId("round-menu-trigger"));
    await view.user.click(await screen.findByTestId("round-delete"));
    await view.user.click(
      await screen.findByRole("button", { name: shared("confirmCancel") }),
    );

    // Then
    expect(view.navigation.replace).not.toHaveBeenCalled();
    expect(view.records.round(CREATED_ROUND_ID).kind).toBe("shown");
  });
});

describe("テンキーの高さと追従", () => {
  it("テンキーの高さを測って下端の枠の高さにし、領域の大きさが変わると指す行へ追従する", async () => {
    // Given: 大きさの変化を知らせるResizeObserver。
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

    // When
    act(() => {
      for (const notify of observers)
        notify([{ contentRect: { height: 300 } }]);
    });

    // Then
    expect(screen.getByTestId("bottom-frame")).toHaveStyle({
      minHeight: "300px",
    });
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

describe("旧いテストから写した細部", () => {
  it("画面へ反映される前に続けて押しても、同じマスへ重ねて書かず、エンドの終わりの次は次のエンドへ書く", async () => {
    // Given
    const view = await openCreated();

    // When
    for (const score of ["10", "9", "8", "7", "6", "5", "X"]) {
      fireEvent.click(screen.getByTestId(`score-button-${score}`));
    }

    // Then
    const shots = shownState(view).shots.map(
      (shot) => `${shot.end_number}:${shot.shot_number}:${shot.score_str}`,
    );
    expect(shots).toEqual([
      "1:1:10",
      "1:2:9",
      "1:3:8",
      "1:4:7",
      "1:5:6",
      "1:6:5",
      "2:1:X",
    ]);
  });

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
  it("経路によらず、取得中の枠を描き、水和の目印を付けない", () => {
    // Given
    const ledger = createRecordsHarness();
    window.history.replaceState(null, "", roundPathOf(CREATED_ROUND_ID));

    // When
    const html = renderToString(
      <IntlTestProvider>
        <RoundRecordsProvider records={ledger.records}>
          <ReferenceProvider
            reference={
              { targetFaces: { fetch: vi.fn() } } as unknown as Reference
            }
          >
            <ScorecardProvider
              deps={{
                navigation: { go: vi.fn(), replace: vi.fn() },
                whenOnline: () => () => {},
              }}
            >
              <RoundDetailScreen />
            </ScorecardProvider>
          </ReferenceProvider>
        </RoundRecordsProvider>
      </IntlTestProvider>,
    );

    // Then
    expect(html).toContain("skeleton");
    expect(html).not.toContain("data-hydrated");
  });

  it("文脈の外では、詳細の画面の土台を読めない", () => {
    function Probe() {
      useScorecardDeps();
      return null;
    }
    expect(() => renderToString(<Probe />)).toThrow("ScorecardProvider");
  });
});
