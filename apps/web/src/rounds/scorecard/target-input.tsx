import { useTranslations } from "next-intl";
import {
  type PointerEvent,
  type ReactNode,
  useCallback,
  useRef,
  useState,
} from "react";
import { cn } from "@/ui";
import { TargetFaceSpots } from "../parts";
import type { ShotCell, TargetFaceLayout } from "../rules";
import { type ShotPosition, scoreAtPosition } from "./shot-position";
import {
  type AreaLayout,
  drawingBounds,
  initialView,
  movedView,
  type PinchStart,
  pinchedView,
  positionOf,
  screenOf,
  type TargetView,
  TOUCH_OFFSET,
  viewScale,
  zoomedView,
} from "./target-view";

// 的に描く、着弾位置のある矢。`pointed`は、指しているマスの矢か。
export type TargetMark = {
  cell: ShotCell;
  position: ShotPosition;
  pointed: boolean;
};

// 矢の印。画面上の大きさは、拡大・縮小や的の大きさによらず一定で、中心を矢の着弾位置に置く。
// 指しているマスの矢は、ほかの矢と同じ大きさと描き方(半透明の塗りと背景色の縁)で、塗りの色だけを変える。塗りの色は、的の帯(黄・赤・青・黒・白)のどれとも、ほかの矢の濃い色とも違う色相にする。
const MARK_CLASS =
  "absolute size-10.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-6 border-background";
const FILL_CLASS = "bg-foreground/70";
const POINTED_FILL_CLASS = "bg-fuchsia-500/70";

// 置く・動かす間の点数の表示。ポインターの上に、ポインターの輪(直径42px)から8px離して置き、狙う点も指(ポインターの下)も隠さない。上に重ねたボタンの行より手前に描く。
const SCORE_LABEL_CLASS =
  "pointer-events-none absolute z-10 flex h-7 min-w-9 -translate-x-1/2 -translate-y-full items-center justify-center rounded-md bg-background/90 px-2 font-semibold text-foreground shadow-md";
const SCORE_LABEL_GAP = 29;

// 矢の印を押した指(マウス)が、この画面上の距離(px)より動くと、その矢を動かし始める。これ以下の動きは手ぶれとして扱い、離してもその矢のマスを指すだけにする。
const DRAG_THRESHOLD = 8;

// 的の上の操作の状態。
// 押すは、矢の印を押して(その矢のマスを指して)、まだ動かし始めていない状態で、押した点を持つ。
// 置くは、1本目の指(マウスのボタン)のポインターの位置を持ち、離すと指しているマスへ書く。矢の印を押して動かし始めたときも置くになる(押したときにそのマスを指したので、書く先は同じ矢である)。
// 二本指は、始まりの状態と2本の指を持つ。2本目の指が離れた後は`start`がnullで、全ての指が離れるまで何もしない。
type Gesture =
  | { kind: "idle" }
  | { kind: "press"; pointerId: number; start: ScreenPoint }
  | { kind: "place"; pointerId: number; position: ShotPosition }
  | { kind: "pinch"; start: PinchStart | null; ids: [number, number] | null };

const IDLE: Gesture = { kind: "idle" };

type ScreenPoint = { x: number; y: number };

// 要素の大きさ。描くためだけに使い、画面の点と着弾位置の対応は、事象のときの領域の矩形から求める。
function useElementSize() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const observe = useCallback((element: HTMLDivElement) => {
    // 大きさは余白と枠線を含む外形で測る。重ねたボタンの行は、下にも行の間と同じ余白(`py-2`)を持ち、隠れていない部分の上端は、ボタンの下端からその余白だけ下になる。
    // 付けたときに一度測り、最初に画面に出す時点で大きさを持たせる(ResizeObserverの最初の通知は、大きさ0のまま一度描いた後に届く)。
    const rect = element.getBoundingClientRect();
    setSize({ width: rect.width, height: rect.height });
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const [box] = entry.borderBoxSize;
        if (box) setSize({ width: box.inlineSize, height: box.blockSize });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { size, observe };
}

// SafariがタッチパッドのピンチでWheelEventの代わりに送る事象(標準でないため型を持たない)。`scale`は始まりからの倍率。
type GestureLikeEvent = Event & {
  scale: number;
  clientX: number;
  clientY: number;
};

type TouchpadHandlers = {
  wheel(event: WheelEvent): void;
  gestureStart(event: GestureLikeEvent): void;
  gestureChange(event: GestureLikeEvent): void;
};

// タッチパッドの二本指の操作(ピンチと二本指のスクロール)を、ページの拡大・スクロールでなく的の拡大・移動にする。
// ブラウザはこれらをポインターの事象でなく、ホイールの事象(ピンチは`ctrlKey`付き)とSafariのジェスチャーの事象で送る。既定の動きを止めるため、受動的でない購読にする。
function useTouchpadGestures(handlers: { current: TouchpadHandlers }) {
  return useCallback(
    (element: HTMLElement) => {
      const wheel = (event: WheelEvent) => handlers.current.wheel(event);
      const start = (event: Event) =>
        handlers.current.gestureStart(event as GestureLikeEvent);
      const change = (event: Event) =>
        handlers.current.gestureChange(event as GestureLikeEvent);
      const prevent = (event: Event) => event.preventDefault();
      element.addEventListener("wheel", wheel, { passive: false });
      element.addEventListener("gesturestart", start);
      element.addEventListener("gesturechange", change);
      element.addEventListener("gestureend", prevent);
      return () => {
        element.removeEventListener("wheel", wheel);
        element.removeEventListener("gesturestart", start);
        element.removeEventListener("gesturechange", change);
        element.removeEventListener("gestureend", prevent);
      };
    },
    [handlers],
  );
}

// ホイールの1行・1ページを画面上の長さ(px)にする。
function wheelUnit(event: WheelEvent, pageHeight: number): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return 16;
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return pageHeight;
  return 1;
}

// タッチパッドのピンチの量(px)あたりの拡大の速さ。
const WHEEL_ZOOM_RATE = 0.01;

// 的入力の的。テンキーの領域全体を的の面(的と余白)にし、最上段などのボタン(`controls`)をその上に重ねる。
// 指しているマスの距離の的を描き、触れて離した位置で矢を置き、的の矢を押して動かす。二本指(タッチパッドを含む)で拡大・縮小し、動かす。
// 触れる領域はCSSで変形せず、画面の点と着弾位置の対応は、領域の矩形と拡大・移動の状態から求める。
// 的の中心は、重ねたボタンの行を除いた見える部分の中心に置く。全体まで縮小したときは、見える部分の上下にずらし幅を空け、ボタンに隠れず、下端まで指せるようにする。
export function TargetInput({
  face,
  marks,
  controls,
  onSelectCell,
  onPlace,
}: {
  // 的。`format`は境界線の太さを決める。
  face: TargetFaceLayout & { format: string };
  // 的の上に重ねるボタン。ボタンの間の隙間は的に触れられる。
  controls: ReactNode;
  marks: readonly TargetMark[];
  // 的の矢を押したとき、その矢のマスを指す。
  onSelectCell: (cell: ShotCell) => void;
  // 離したときのポインターの位置で、指しているマスへ書く。
  onPlace: (position: ShotPosition) => void;
}) {
  const t = useTranslations("rounds");
  const bounds = drawingBounds(face);
  const { size, observe } = useElementSize();
  const { size: controlsSize, observe: observeControls } = useElementSize();
  const top = controlsSize.height;
  const layout: AreaLayout = { ...size, top, bottom: TOUCH_OFFSET };
  // 拡大・移動するまでは、開いたときの状態を領域の大きさから求める(領域の大きさが決まる前や、向きが変わったときにも合わせる)。
  const [changedView, setView] = useState<TargetView | null>(null);
  const view = changedView ?? initialView(face, layout, bounds);
  const [gesture, setGestureState] = useState<Gesture>(IDLE);
  // 事象の間で読む最新の値。連続する事象の間に描き直しが挟まるとは限らないため、参照で持つ。
  const latest = useRef({ view, gesture });
  latest.current.view = view;
  const pointers = useRef(new Map<number, ScreenPoint>());

  function setGesture(next: Gesture) {
    latest.current.gesture = next;
    setGestureState(next);
  }

  function changeView(next: TargetView) {
    latest.current.view = next;
    setView(next);
  }

  // 事象の点の、領域の左上からの位置と、事象のときの領域。
  function areaPoint(
    element: Element,
    event: { clientX: number; clientY: number },
  ): { rect: AreaLayout; point: ScreenPoint } {
    const rect = element.getBoundingClientRect();
    return {
      rect: {
        width: rect.width,
        height: rect.height,
        top,
        bottom: TOUCH_OFFSET,
      },
      point: { x: event.clientX - rect.left, y: event.clientY - rect.top },
    };
  }

  // ポインターの位置。タッチでは指の上へずらし幅だけ離し、マウスとペンでは押した点にする。
  function pointerPosition(
    event: PointerEvent<HTMLDivElement>,
  ): ShotPosition | null {
    const { rect, point } = areaPoint(event.currentTarget, event);
    const offset = event.pointerType === "touch" ? TOUCH_OFFSET : 0;
    return positionOf(rect, bounds, latest.current.view, {
      x: point.x,
      y: point.y - offset,
    });
  }

  function startPinch() {
    const [first, second] = Array.from(pointers.current.entries());
    if (!first || !second) {
      setGesture({ kind: "pinch", start: null, ids: null });
      return;
    }
    setGesture({
      kind: "pinch",
      start: { view: latest.current.view, first: first[1], second: second[1] },
      ids: [first[0], second[0]],
    });
  }

  function handleDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointers.current.set(
      event.pointerId,
      areaPoint(event.currentTarget, event).point,
    );
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const current = latest.current.gesture;
    if (current.kind === "pinch") return;
    if (current.kind !== "idle") {
      // 2本目の指が触れたら、何も書かずに二本指の操作にする。動かしていた矢は元の位置に戻る。
      startPinch();
      return;
    }
    const cell = markCellOf(event.target, marks);
    if (cell) {
      // 矢の印を押したら、その矢のマスを指す。印は動かし始めるまで元の位置に残す。
      onSelectCell(cell);
      setGesture({
        kind: "press",
        pointerId: event.pointerId,
        start: areaPoint(event.currentTarget, event).point,
      });
      return;
    }
    const position = pointerPosition(event);
    if (!position) return;
    setGesture({ kind: "place", pointerId: event.pointerId, position });
  }

  function handleMove(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(event.pointerId)) return;
    const { rect, point } = areaPoint(event.currentTarget, event);
    pointers.current.set(event.pointerId, point);
    const current = latest.current.gesture;
    if (current.kind === "pinch") {
      if (!current.start || !current.ids) return;
      const first = pointers.current.get(current.ids[0]);
      const second = pointers.current.get(current.ids[1]);
      if (!first || !second) return;
      changeView(pinchedView(rect, bounds, current.start, first, second));
      return;
    }
    if (current.kind === "idle" || current.pointerId !== event.pointerId) {
      return;
    }
    if (
      current.kind === "press" &&
      Math.hypot(point.x - current.start.x, point.y - current.start.y) <=
        DRAG_THRESHOLD
    ) {
      return;
    }
    const position = pointerPosition(event);
    if (!position) return;
    setGesture({ kind: "place", pointerId: current.pointerId, position });
  }

  // 指(マウスのボタン)を離したとき。置くの指なら、ポインターの位置で書く。
  function handleUp(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(event.pointerId)) return;
    const current = latest.current.gesture;
    if (current.kind === "press") {
      // 動かさずに離したら、指したマスのまま何も書かない。
      if (current.pointerId === event.pointerId) setGesture(IDLE);
      return;
    }
    if (current.kind === "place") {
      if (current.pointerId !== event.pointerId) return;
      setGesture(IDLE);
      onPlace(pointerPosition(event) ?? current.position);
      return;
    }
    if (current.kind === "pinch") {
      if (pointers.current.size === 0) setGesture(IDLE);
      else if (current.start) setGesture({ ...current, start: null });
    }
  }

  // 操作が取り消されたとき(ブラウザがジェスチャーとして奪ったときなど)。何も書かない。
  function handleCancel(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(event.pointerId)) return;
    const current = latest.current.gesture;
    if (pointers.current.size === 0) setGesture(IDLE);
    else if (current.kind !== "pinch")
      setGesture({ kind: "pinch", start: null, ids: null });
    else if (current.start) setGesture({ ...current, start: null });
  }

  // タッチパッドの操作。Safariのピンチは、始まりの状態からの倍率で届く。
  // タッチ画面の二本指はポインターの事象で扱うので、ジェスチャーの事象は、触れている指が無いときだけ的に効かせる。
  const gestureBase = useRef(view);
  const touchpad = useRef<TouchpadHandlers>({
    wheel() {},
    gestureStart() {},
    gestureChange() {},
  });
  touchpad.current = {
    wheel(event) {
      event.preventDefault();
      const element = event.currentTarget as Element;
      const { rect, point } = areaPoint(element, event);
      const unit = wheelUnit(event, rect.height);
      const current = latest.current.view;
      changeView(
        event.ctrlKey
          ? zoomedView(
              rect,
              bounds,
              current,
              point,
              Math.exp(-event.deltaY * unit * WHEEL_ZOOM_RATE),
            )
          : movedView(
              rect,
              bounds,
              current,
              -event.deltaX * unit,
              -event.deltaY * unit,
            ),
      );
    },
    gestureStart(event) {
      event.preventDefault();
      gestureBase.current = latest.current.view;
    },
    gestureChange(event) {
      event.preventDefault();
      if (pointers.current.size > 0) return;
      const { rect, point } = areaPoint(event.currentTarget as Element, event);
      const current = latest.current.view;
      const factor = (gestureBase.current.zoom * event.scale) / current.zoom;
      changeView(zoomedView(rect, bounds, current, point, factor));
    },
  };
  const observeGestures = useTouchpadGestures(touchpad);
  const observeArea = useCallback(
    (element: HTMLDivElement) => {
      const unobserveSize = observe(element);
      const unobserveGestures = observeGestures(element);
      return () => {
        unobserveSize();
        unobserveGestures();
      };
    },
    [observe, observeGestures],
  );

  const scale = viewScale(layout, bounds, view);
  const origin = screenOf(layout, bounds, view, { x: 0, y: 0 });
  const placing = gesture.kind === "place" ? gesture.position : null;
  const pointer = placing && screenOf(layout, bounds, view, placing);
  // 置く間に、今離したときの点数を出す。判定は離したときと同じである。
  const pointerScore =
    placing && scoreAtPosition(face.target_face_spots, placing).scoreStr;
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={observeArea}
        data-testid="target-input"
        // 背景は余白(離すとMになる場所)で、領域全体を的の面にする。
        className="absolute inset-0 touch-none select-none overflow-hidden bg-muted"
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        onPointerCancel={handleCancel}
      >
        <svg className="absolute inset-0 size-full" aria-hidden="true">
          <g transform={`translate(${origin.x} ${origin.y}) scale(${scale})`}>
            <TargetFaceSpots
              spots={face.target_face_spots}
              format={face.format}
            />
          </g>
        </svg>
        {marks.map((mark) => {
          // 置く間は、書き換える矢(指しているマスの矢)の印を描かない。離して確定すると、その位置に印が出る。
          if (placing && mark.pointed) return null;
          const at = screenOf(layout, bounds, view, mark.position);
          return (
            <span
              key={`${mark.cell.endNumber}-${mark.cell.shotNumber}`}
              role="img"
              aria-label={t("targetShotMark", {
                end: String(mark.cell.endNumber),
                shot: String(mark.cell.shotNumber),
              })}
              data-mark-shot={mark.cell.shotNumber}
              data-pointed={mark.pointed || undefined}
              className={cn(
                MARK_CLASS,
                mark.pointed ? POINTED_FILL_CLASS : FILL_CLASS,
              )}
              style={{ left: at.x, top: at.y }}
            />
          );
        })}
        {pointer && (
          <>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-10.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-3 border-foreground after:absolute after:inset-0 after:m-auto after:size-1.5 after:rounded-full after:bg-foreground"
              style={{ left: pointer.x, top: pointer.y }}
            />
            <span
              aria-hidden="true"
              data-testid="target-pointer-score"
              className={SCORE_LABEL_CLASS}
              style={{ left: pointer.x, top: pointer.y - SCORE_LABEL_GAP }}
            >
              {pointerScore}
            </span>
          </>
        )}
      </div>
      {/* ボタンだけが押せ、ボタンの間の隙間は下の的に触れる。 */}
      <div
        ref={observeControls}
        className="pointer-events-none relative mx-auto flex w-full max-w-xl flex-col gap-2 px-4 py-2 *:*:pointer-events-auto"
      >
        {controls}
      </div>
    </div>
  );
}

// 押した要素が矢の印なら、その矢のマス。印は同じエンドの矢なので、マスの番号で見分ける。
function markCellOf(
  target: EventTarget,
  marks: readonly TargetMark[],
): ShotCell | null {
  if (!(target instanceof Element)) return null;
  const shot = target
    .closest("[data-mark-shot]")
    ?.getAttribute("data-mark-shot");
  return marks.find((m) => String(m.cell.shotNumber) === shot)?.cell ?? null;
}
