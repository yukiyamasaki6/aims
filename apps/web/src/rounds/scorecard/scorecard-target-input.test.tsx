// 詳細の画面の的入力(rounds/shot-position)を、記録の持ち主の実物の上で確かめる。
// 触れる領域の矩形は固定し、絶対の座標でなく、記録した座標どうしを比べる(余白の幅や描画の縮尺によらない)。
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import type { Shot } from "../rules";
import { seedTargetFace } from "../rules/target-face-test-helpers";
import {
  CREATED_ROUND_ID,
  createRound,
  renderScorecard,
  roundPathOf,
} from "./scorecard-render-test-helpers";
import { scoreAtPosition } from "./shot-position";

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
  vi.restoreAllMocks();
  viewport.restore();
  window.history.replaceState(null, "", "/");
});

type View = Awaited<ReturnType<typeof renderScorecard>>;
type Point = { x: number; y: number };
type PointerOptions = {
  id?: number;
  kind?: "mouse" | "touch";
  // 事象を受ける要素。省くと触れる領域。
  target?: Element;
};

// 触れる領域の画面上の矩形(左上(0,100)、幅300、高さ400)。
const AREA = { left: 0, top: 100, width: 300, height: 400 };
// 領域の上の角。描画の範囲の端に留まり、どの帯の外でもある。
const CORNER: Point = { x: 2, y: 102 };
const OUTDOOR_80 = seedTargetFace("A2");

// 触れる領域。矩形を固定する(的が替わると要素が替わるため、事象のたびに固定し直す)。
function area(): HTMLElement {
  const element = screen.getByTestId("target-input");
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    ...AREA,
    x: AREA.left,
    y: AREA.top,
    right: AREA.left + AREA.width,
    bottom: AREA.top + AREA.height,
    toJSON: () => AREA,
  });
  return element;
}

function pointerInit(at: Point, options: PointerOptions) {
  return {
    pointerId: options.id ?? 1,
    pointerType: options.kind ?? "mouse",
    button: 0,
    clientX: at.x,
    clientY: at.y,
  };
}

function down(at: Point, options: PointerOptions = {}) {
  const target = area();
  fireEvent.pointerDown(options.target ?? target, pointerInit(at, options));
}

function move(at: Point, options: PointerOptions = {}) {
  fireEvent.pointerMove(area(), pointerInit(at, options));
}

function up(at: Point, options: PointerOptions = {}) {
  fireEvent.pointerUp(area(), pointerInit(at, options));
}

// 押して、動かさずに離す。
function tap(at: Point, options: PointerOptions = {}) {
  down(at, options);
  up(at, options);
}

// 2本の指を置き、それぞれ動かして、両方離す。
function pinch(from: [Point, Point], to: [Point, Point]) {
  down(from[0], { id: 11, kind: "touch" });
  down(from[1], { id: 12, kind: "touch" });
  move(to[0], { id: 11, kind: "touch" });
  move(to[1], { id: 12, kind: "touch" });
  up(to[0], { id: 11, kind: "touch" });
  up(to[1], { id: 12, kind: "touch" });
}

// 開いたときは中心部を拡大して見せるので、二本指で縮めて全体(最も小さい大きさ)を見せる。
function showWhole() {
  const center = {
    x: AREA.left + AREA.width / 2,
    y: AREA.top + AREA.height / 2,
  };
  pinch(fingers(center, 160), fingers(center, 10));
}

// 中点`center`の左右に、間隔`gap`で置いた2本の指。
function fingers(center: Point, gap: number): [Point, Point] {
  return [
    { x: center.x - gap / 2, y: center.y },
    { x: center.x + gap / 2, y: center.y },
  ];
}

function mark(end: number, shot: number) {
  return screen.queryByRole("img", {
    name: t("targetShotMark", { end: String(end), shot: String(shot) }),
  });
}

function pointed() {
  return document
    .querySelector('[data-ring="cell"]')
    ?.getAttribute("data-testid");
}

function shownState(view: View) {
  const round = view.records.round(CREATED_ROUND_ID);
  if (round.kind !== "shown") throw new Error(round.kind);
  return round.state;
}

// マス(距離の番号、エンド、マスの番号)の矢。無ければundefined。
function shotAt(
  view: View,
  distance: number,
  end: number,
  shot: number,
): Shot | undefined {
  const state = shownState(view);
  const distanceId = state.distances[distance - 1].id;
  return state.shots.find(
    (s) =>
      s.distance_id === distanceId &&
      s.end_number === end &&
      s.shot_number === shot,
  );
}

function positionAt(view: View, distance: number, end: number, shot: number) {
  const found = shotAt(view, distance, end, shot);
  if (!found || found.x === null || found.y === null) {
    throw new Error(`${distance}-${end}-${shot}に着弾位置が無い`);
  }
  return { x: found.x, y: found.y };
}

async function toggleInput(view: View) {
  await view.user.click(screen.getByTestId("keypad-input-toggle"));
}

// 作成したラウンド(70m、122cmの的、6射×6エンド)を開き、的入力に切り替える。
async function openTarget(
  prepare: NonNullable<
    Parameters<typeof renderScorecard>[0]
  >["prepare"] = createRound,
) {
  const view = await renderScorecard({
    path: roundPathOf(CREATED_ROUND_ID),
    prepare,
  });
  await screen.findByTestId("shot-cell-1-1-1");
  await toggleInput(view);
  return view;
}

async function chooseShooter(view: View, number: string) {
  await view.user.click(
    screen.getByRole("combobox", { name: t("shooterSelectLabel") }),
  );
  await view.user.click(
    await screen.findByRole("option", {
      name: t("shooterLabel", { number }),
    }),
  );
}

describe("的入力", () => {
  it("切り替えを押すと的と、戻す・進む・クリアが出て、切り替えの読み上げの名前がテンキー入力への切り替えになり、テンキーを閉じて開き直しても的入力のままで、もう一度押すと点数のキーに戻る", async () => {
    // Given
    const view = await renderScorecard({
      path: roundPathOf(CREATED_ROUND_ID),
      prepare: createRound,
    });
    await screen.findByTestId("shot-cell-1-1-1");

    // When
    await toggleInput(view);
    const opened = {
      target: screen.queryByTestId("target-input") !== null,
      label: screen
        .getByTestId("keypad-input-toggle")
        .getAttribute("aria-label"),
      editRow: ["undo", "redo", "clear"].every(
        (key) => screen.queryByTestId(`score-button-${key}`) !== null,
      ),
    };
    await view.user.click(screen.getByTestId("keypad-toggle"));
    await view.user.click(screen.getByTestId("shot-cell-1-1-1"));
    const reopened = screen.queryByTestId("target-input") !== null;
    await toggleInput(view);

    // Then
    expect(opened).toEqual({
      target: true,
      label: "テンキー入力に切り替える",
      editRow: true,
    });
    expect(reopened).toBe(true);
    expect(screen.queryByTestId("target-input")).toBeNull();
    expect(screen.getByTestId("score-button-9")).toBeInTheDocument();
    expect(
      screen.getByTestId("keypad-input-toggle").getAttribute("aria-label"),
    ).toBe("的入力に切り替える");
  });

  describe("置く", () => {
    it("マウスで離すまで記録せず、離すと指していたマスに選択中の射手で、離した位置で記録して次のマスを指し、印を出す", async () => {
      // Given
      const view = await openTarget();
      await chooseShooter(view, "2");
      const p = { x: 180, y: 260 };
      const q = { x: 200, y: 240 };

      // When
      down(p);
      const whilePressed = shownState(view).shots.length;
      up(p);
      down(CORNER);
      move(q);
      up(q);

      // Then
      expect(whilePressed).toBe(0);
      expect(shotAt(view, 1, 1, 1)?.shooter_number).toBe(2);
      expect(shotAt(view, 1, 1, 2)).toMatchObject({
        shooter_number: 2,
        score_str: expect.not.stringMatching(/^M$/),
      });
      const first = positionAt(view, 1, 1, 1);
      const second = positionAt(view, 1, 1, 2);
      expect(second.x).toBeGreaterThan(first.x);
      expect(second.y).toBeGreaterThan(first.y);
      expect(pointed()).toBe("shot-cell-1-1-3");
      expect(mark(1, 1)).not.toBeNull();
      expect(mark(1, 2)).not.toBeNull();
    });

    it("同じ画面の点で離すと、タッチはマウスと横の座標が同じで、上にずれる", async () => {
      // Given
      const view = await openTarget();
      const p = { x: 180, y: 300 };

      // When
      tap(p);
      tap(p, { id: 2, kind: "touch" });

      // Then
      const mouse = positionAt(view, 1, 1, 1);
      const touch = positionAt(view, 1, 1, 2);
      expect(touch.x).toBe(mouse.x);
      expect(touch.y).toBeGreaterThan(mouse.y);
    });

    it("下の帯の中の点で離しても、同じ横の位置ではるか下で離しても、同じ描画の範囲の端の位置を記録する", async () => {
      // Given
      const view = await openTarget();
      showWhole();

      // When
      tap({ x: 180, y: AREA.top + AREA.height - 5 });
      tap({ x: 180, y: AREA.top + AREA.height * 5 });

      // Then
      expect(positionAt(view, 1, 1, 2)).toEqual(positionAt(view, 1, 1, 1));
    });
  });

  describe("取り消し", () => {
    it.each<[string, () => void]>([
      [
        "2本目の指が触れる",
        () => {
          down({ x: 100, y: 400 }, { id: 2, kind: "touch" });
          up({ x: 220, y: 220 }, { id: 1, kind: "touch" });
          move({ x: 120, y: 380 }, { id: 2, kind: "touch" });
          up({ x: 120, y: 380 }, { id: 2, kind: "touch" });
        },
      ],
      [
        "操作が取り消される",
        () => {
          fireEvent.pointerCancel(
            area(),
            pointerInit({ x: 220, y: 220 }, { id: 1, kind: "touch" }),
          );
        },
      ],
    ])(
      "印を動かしている間に%sと、全ての指を離すまで何も書かず、印は元のままで、その後の1回は記録する",
      async (_label, interrupt) => {
        // Given
        const view = await openTarget();
        tap({ x: 180, y: 260 });
        const before = shownState(view).shots;
        const placed = positionAt(view, 1, 1, 1);
        const target = mark(1, 1);
        if (!target) throw new Error("印が無い");

        // When
        down({ x: 180, y: 260 }, { id: 1, kind: "touch", target });
        move({ x: 220, y: 220 }, { id: 1, kind: "touch" });
        interrupt();
        const afterInterrupt = shownState(view).shots;
        const markAfterInterrupt = mark(1, 1);
        tap({ x: 220, y: 220 });

        // Then
        expect(afterInterrupt).toEqual(before);
        expect(markAfterInterrupt).not.toBeNull();
        expect(shownState(view).shots).not.toEqual(before);
        const after = shotAt(view, 1, 1, 1);
        expect(after?.x).toBeGreaterThan(placed.x);
      },
    );
  });

  describe("二本指", () => {
    it("縮めても全体より小さくならず、間隔を2倍にすると、同じ画面の点の中点からの差が約半分になり、二本指では記録しない", async () => {
      // Given
      const view = await openTarget();
      showWhole();
      const m = { x: 150, y: 300 };
      const q = { x: 190, y: 260 };
      tap(m);
      tap(q);

      // When
      pinch(fingers(m, 80), fingers(m, 40));
      tap(q);
      pinch(fingers(m, 40), fingers(m, 80));
      tap(q);

      // Then
      expect(shownState(view).shots).toHaveLength(4);
      const center = positionAt(view, 1, 1, 1);
      const first = positionAt(view, 1, 1, 2);
      expect(positionAt(view, 1, 1, 3)).toEqual(first);
      const zoomed = positionAt(view, 1, 1, 4);
      expect(zoomed.x - center.x).toBeCloseTo((first.x - center.x) / 2, 1);
      expect(zoomed.y - center.y).toBeCloseTo((first.y - center.y) / 2, 1);
    });

    it("拡大した後に2本指を右へ動かすと、同じ画面の点の横の座標が小さくなる", async () => {
      // Given
      const view = await openTarget();
      const center = { x: 150, y: 300 };
      const p = { x: 180, y: 260 };
      pinch(fingers(center, 80), fingers(center, 160));

      // When
      tap(p);
      pinch(fingers(center, 80), fingers({ x: 190, y: 300 }, 80));
      tap(p);

      // Then
      expect(positionAt(view, 1, 1, 2).x).toBeLessThan(
        positionAt(view, 1, 1, 1).x,
      );
    });
  });

  describe("的の矢", () => {
    // マス1-1-1に、射手2の着弾位置のある矢。
    async function openWithShooter2Shot() {
      return openTarget((ledger) => {
        const roundId = createRound(ledger);
        const shown = ledger.records.round(roundId);
        if (shown.kind !== "shown") throw new Error(shown.kind);
        ledger.records.setShot(
          roundId,
          {
            distanceId: shown.state.distances[0].id,
            endNumber: 1,
            shotNumber: 1,
          },
          { scoreStr: "8", scoreInt: 8, shooterNumber: 2, x: 10, y: 10 },
        );
      });
    }

    it("押すとその矢のマスを指し、動かして離すと同じ矢の位置と点数が変わって射手は変わらず次のマスを指し、タッチで動かさず離すと指すだけで位置は変わらない", async () => {
      // Given
      const view = await openWithShooter2Shot();
      showWhole();
      const pointedBefore = pointed();
      const low = { x: 180, y: 380 };

      // When
      down({ x: 150, y: 300 }, { target: mark(1, 1) ?? undefined });
      const pointedWhilePressed = pointed();
      move(CORNER);
      up(CORNER);
      const pointedAfterDrag = pointed();
      const toCorner = shotAt(view, 1, 1, 1);
      down(CORNER, { target: mark(1, 1) ?? undefined });
      move(low);
      up(low);
      const byMouse = positionAt(view, 1, 1, 1);
      down(low, { id: 2, kind: "touch", target: mark(1, 1) ?? undefined });
      up(low, { id: 2, kind: "touch" });

      // Then
      expect(pointedBefore).toBe("shot-cell-1-1-2");
      expect(pointedWhilePressed).toBe("shot-cell-1-1-1");
      expect(pointedAfterDrag).toBe("shot-cell-1-1-2");
      expect(toCorner).toMatchObject({ score_str: "M", shooter_number: 2 });
      const byTouch = shotAt(view, 1, 1, 1);
      expect(byTouch?.shooter_number).toBe(2);
      expect(byTouch?.x).toBe(byMouse.x);
      expect(byTouch?.y).toBe(byMouse.y);
      expect(shotAt(view, 1, 1, 2)).toBeUndefined();
      expect(pointed()).toBe("shot-cell-1-1-1");
    });
  });

  it("着弾位置のある矢にテンキーで同じ点数を書くと印が消え、一つ戻ると同じ位置で印が再び出る", async () => {
    // Given
    const view = await openTarget();
    tap({ x: 180, y: 260 });
    const placed = shotAt(view, 1, 1, 1);
    if (!placed) throw new Error("矢が無い");

    // When
    await view.user.click(screen.getByTestId("shot-cell-1-1-1"));
    await toggleInput(view);
    await view.user.click(
      screen.getByTestId(`score-button-${placed.score_str}`),
    );
    await toggleInput(view);
    const markAfterKeypad = mark(1, 1);
    await view.user.click(screen.getByTestId("score-button-undo"));

    // Then
    expect(markAfterKeypad).toBeNull();
    expect(mark(1, 1)).not.toBeNull();
    expect(shotAt(view, 1, 1, 1)).toEqual(placed);
  });

  it("指しているマスと同じエンドの着弾位置のある矢だけ印を出し、別の距離のマスを指すとその距離の的で記録し、戻って拡大しても持ち越さない", async () => {
    // Given
    // 距離1(122cmの的)のエンド1に位置のある矢と位置の無い矢、エンド2に位置のある矢。距離2(80cmの的)のエンド1に位置のある矢。
    const view = await openTarget((ledger) => {
      const roundId = createRound(ledger);
      const { distanceId: second } = ledger.records.addDistance(roundId);
      ledger.records.changeDistance(roundId, second, {
        config: {
          totalEnds: 6,
          arrowsPerEnd: 6,
          targetFaceId: OUTDOOR_80.id,
        },
      });
      const shown = ledger.records.round(roundId);
      if (shown.kind !== "shown") throw new Error(shown.kind);
      const [first] = shown.state.distances;
      const put = (
        distanceId: string,
        endNumber: number,
        shotNumber: number,
        x: number | null,
        y: number | null,
      ) =>
        ledger.records.setShot(
          roundId,
          { distanceId, endNumber, shotNumber },
          { scoreStr: "9", scoreInt: 9, shooterNumber: 1, x, y },
        );
      put(first.id, 1, 1, 5, 5);
      put(first.id, 1, 2, null, null);
      put(first.id, 2, 1, -5, 5);
      put(second, 1, 1, 5, -5);
    });
    const p = { x: 160, y: 220 };

    // When
    const marks = screen
      .getByTestId("target-input")
      .querySelectorAll('[role="img"]');
    await view.user.click(screen.getByTestId("shot-cell-2-1-2"));
    tap(p);
    await view.user.click(screen.getByTestId("shot-cell-1-1-3"));
    pinch(fingers({ x: 150, y: 300 }, 80), fingers({ x: 150, y: 300 }, 160));
    await view.user.click(screen.getByTestId("shot-cell-2-1-3"));
    tap(p);

    // Then
    expect(Array.from(marks, (m) => m.getAttribute("aria-label"))).toEqual([
      t("targetShotMark", { end: "1", shot: "1" }),
    ]);
    const before = positionAt(view, 2, 1, 2);
    expect(positionAt(view, 2, 1, 3)).toEqual(before);
    const expected = scoreAtPosition(OUTDOOR_80.target_face_spots, before);
    expect(shotAt(view, 2, 1, 2)?.score_str).toBe(expected.scoreStr);
    expect(shotAt(view, 2, 1, 3)?.score_str).toBe(expected.scoreStr);
    // 元の的で判定すると点数が分かれる点で、元の的で判定していないことが分かる。
    expect(
      scoreAtPosition(seedTargetFace("A1").target_face_spots, before).scoreStr,
    ).not.toBe(expected.scoreStr);
  });
});
