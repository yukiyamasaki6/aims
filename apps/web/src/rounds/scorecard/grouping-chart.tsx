import { useTranslations } from "next-intl";
import {
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { TargetFaceSpots } from "../parts";
import { type Shot, shotGrouping, type TargetFaceLayout } from "../rules";
import { ChartCard, ChartNotice, ChartStats } from "./chart-card";
import {
  type AreaLayout,
  type DrawingBounds,
  drawingBounds,
  movedView,
  type PinchStart,
  pinchedView,
  screenOf,
  type TargetView,
  viewScale,
  zoomedView,
} from "./target-view";
import {
  type TouchpadHandlers,
  useElementSize,
  useTouchpadGestures,
  WHEEL_ZOOM_RATE,
  wheelUnit,
} from "./use-target-gestures";

// はじめの表示。描画の範囲の全体を見せる。
const FULL_VIEW: TargetView = { zoom: 1, panX: 0, panY: 0 };
// 的の外の余白の幅の、的の大きさに対する比(大きく外れた矢を入れるとき)。
const MARGIN_RATIO = 0.1;
// 楕円の半径の下限(cm)。半径が0の楕円はSVGが描かないため、一直線の散りも線として描く。
const MIN_ELLIPSE_RADIUS = 0.001;

type ScreenPoint = { x: number; y: number };

// グルーピングのカード。1つのスポットの図に着弾位置を重ね、群の中心と50%楕円を描き、下に射数、集矢直径、中心ずれを置く。矢の絞り込みは、呼ぶ側の分析条件が持つ。
// 図は、二本指、ピンチ、ドラッグで拡大・移動する。一本指と修飾キーの無いホイールは、画面のスクロールに残す。
export function GroupingChart({
  face,
  shots,
}: {
  // 的。`format`は境界線の太さを決める。
  face: TargetFaceLayout & { format: string };
  shots: readonly Shot[];
}) {
  const t = useTranslations("rounds");
  const { points, center, offset, diameter, ellipse } = shotGrouping(
    shots,
    face.target_face_spots,
  );
  // 1つのスポットを的の中心に置いた図。
  const spots = face.target_face_spots
    .slice(0, 1)
    .map((spot) => ({ ...spot, center_x: 0, center_y: 0 }));
  const format = (value: number | null) =>
    value === null ? "-" : value.toFixed(1);
  // 中心ずれの1方向。丸めて0.0になるときは、向きを示さない。
  const shift = (
    value: number | undefined,
    keys: {
      none: "analysisGroupingHorizontal" | "analysisGroupingVertical";
      positive: "analysisGroupingRight" | "analysisGroupingUp";
      negative: "analysisGroupingLeft" | "analysisGroupingDown";
    },
  ) => {
    if (value === undefined) return t(keys.none, { value: "-" });
    const size = Math.abs(value).toFixed(1);
    if (Number(size) === 0) return t(keys.none, { value: size });
    return t(value > 0 ? keys.positive : keys.negative, { value: size });
  };
  const stats = [
    {
      id: "grouping-count",
      label: t("analysisArrowCount"),
      value: points.length === 0 ? "-" : points.length,
    },
    {
      id: "grouping-diameter",
      label: t("analysisGroupingDiameter"),
      value: format(diameter),
      notes: [
        t("analysisGroupingMajor", { value: format(ellipse?.major ?? null) }),
        t("analysisGroupingMinor", { value: format(ellipse?.minor ?? null) }),
      ],
    },
    {
      id: "grouping-offset",
      label: t("analysisGroupingOffset"),
      value: format(offset),
      notes: [
        shift(center?.x, {
          none: "analysisGroupingHorizontal",
          positive: "analysisGroupingRight",
          negative: "analysisGroupingLeft",
        }),
        shift(center?.y, {
          none: "analysisGroupingVertical",
          positive: "analysisGroupingUp",
          negative: "analysisGroupingDown",
        }),
      ],
    },
  ];

  // 全ての矢が入る描画の範囲。的と余白の外に矢があれば、矢まで広げる。最も大きい拡大で見せる範囲は、広げても変えない。
  const base = drawingBounds({ size: face.size, target_face_spots: spots });
  const half = Math.max(
    base.halfWidth,
    ...points.map(
      (p) => Math.max(Math.abs(p.x), Math.abs(p.y)) + face.size * MARGIN_RATIO,
    ),
  );
  const fitted: DrawingBounds = {
    halfWidth: half,
    halfHeight: half,
    maxZoom: (base.maxZoom * half) / base.halfWidth,
  };
  // 拡大している間は、拡大を始めたときの描画の範囲を保ち、絞り込みで矢が変わっても表示を動かさない。全体まで縮小すると、はじめの表示に戻る。
  const [changed, setChanged] = useState<{
    view: TargetView;
    bounds: DrawingBounds;
  } | null>(null);
  const bounds = changed?.bounds ?? fitted;
  const view = changed?.view ?? FULL_VIEW;

  // 事象の間で読む最新の値。連続する事象の間に描き直しが挟まるとは限らないため、参照で持つ。
  const latest = useRef(view);
  latest.current = view;
  function changeView(next: TargetView) {
    const zoomed = next.zoom > 1;
    latest.current = zoomed ? next : FULL_VIEW;
    setChanged(zoomed ? { view: next, bounds } : null);
  }

  const pointers = useRef(new Map<number, ScreenPoint>());
  const pinch = useRef<(PinchStart & { ids: [number, number] }) | null>(null);

  // 事象の点の、領域の左上からの位置と、事象のときの領域。
  function areaPoint(
    element: Element,
    event: { clientX: number; clientY: number },
  ): { rect: AreaLayout; point: ScreenPoint } {
    const rect = element.getBoundingClientRect();
    return {
      rect: { width: rect.width, height: rect.height, top: 0, bottom: 0 },
      point: { x: event.clientX - rect.left, y: event.clientY - rect.top },
    };
  }

  function handleDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointers.current.set(
      event.pointerId,
      areaPoint(event.currentTarget, event).point,
    );
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const [first, second, third] = Array.from(pointers.current);
    if (first && second && !third) {
      pinch.current = {
        view: latest.current,
        first: first[1],
        second: second[1],
        ids: [first[0], second[0]],
      };
    }
  }

  function handleMove(event: PointerEvent<HTMLDivElement>) {
    const from = pointers.current.get(event.pointerId);
    if (!from) return;
    const { rect, point } = areaPoint(event.currentTarget, event);
    pointers.current.set(event.pointerId, point);
    if (pinch.current) {
      const first = pointers.current.get(pinch.current.ids[0]);
      const second = pointers.current.get(pinch.current.ids[1]);
      if (!first || !second) return;
      changeView(pinchedView(rect, bounds, pinch.current, first, second));
      return;
    }
    if (event.pointerType !== "mouse") return;
    changeView(
      movedView(
        rect,
        bounds,
        latest.current,
        point.x - from.x,
        point.y - from.y,
      ),
    );
  }

  function handleEnd(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(event.pointerId)) return;
    if (pinch.current?.ids.includes(event.pointerId)) pinch.current = null;
  }

  // タッチパッドの操作。Safariのピンチは、始まりの状態からの倍率で届く。
  // タッチ画面の二本指はポインターの事象で扱うので、ジェスチャーの事象は、触れている指が無いときだけ図に効かせる。
  const gestureBase = useRef(view);
  const touchpad = useRef<TouchpadHandlers>({
    wheel() {},
    gestureStart() {},
    gestureChange() {},
  });
  touchpad.current = {
    wheel(event) {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const element = event.currentTarget as Element;
      const { rect, point } = areaPoint(element, event);
      const unit = wheelUnit(event, rect.height);
      changeView(
        zoomedView(
          rect,
          bounds,
          latest.current,
          point,
          Math.exp(-event.deltaY * unit * WHEEL_ZOOM_RATE),
        ),
      );
    },
    gestureStart(event) {
      event.preventDefault();
      gestureBase.current = latest.current;
    },
    gestureChange(event) {
      event.preventDefault();
      if (pointers.current.size > 0) return;
      const { rect, point } = areaPoint(event.currentTarget as Element, event);
      const current = latest.current;
      const factor = (gestureBase.current.zoom * event.scale) / current.zoom;
      changeView(zoomedView(rect, bounds, current, point, factor));
    },
  };
  const { size, observe } = useElementSize();
  const observeGestures = useTouchpadGestures(touchpad);
  const area = useRef<HTMLDivElement | null>(null);
  const observeArea = useCallback(
    (element: HTMLDivElement) => {
      area.current = element;
      const unobserveSize = observe(element);
      const unobserveGestures = observeGestures(element);
      return () => {
        unobserveSize();
        unobserveGestures();
      };
    },
    [observe, observeGestures],
  );
  // 二本指の動きは、縦のスクロールとして画面に渡さない。
  useEffect(() => {
    const element = area.current;
    const keep = (event: TouchEvent) => {
      if (event.touches.length > 1) event.preventDefault();
    };
    element?.addEventListener("touchmove", keep, { passive: false });
    return () => element?.removeEventListener("touchmove", keep);
  }, []);

  const layout: AreaLayout = { ...size, top: 0, bottom: 0 };
  const scale = viewScale(layout, bounds, view);
  const origin = screenOf(layout, bounds, view, { x: 0, y: 0 });
  const centerAt = center && screenOf(layout, bounds, view, center);
  return (
    <ChartCard title={t("analysisGroupingHeading")}>
      {/* 高さは200pxで、幅はカードいっぱいにする。 */}
      <div
        ref={observeArea}
        role="img"
        aria-label={t("analysisGroupingTarget")}
        data-testid="analysis-grouping-target"
        className="relative h-50 w-full touch-pan-y select-none overflow-hidden"
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleEnd}
        onPointerCancel={handleEnd}
      >
        {/* 矢が無いときは、的の全体をぼかして、上の文を読めるようにする。 */}
        <svg
          className={`absolute inset-0 size-full ${points.length === 0 ? "opacity-20 blur-xs" : ""}`}
          aria-hidden="true"
        >
          <g transform={`translate(${origin.x} ${origin.y}) scale(${scale})`}>
            <TargetFaceSpots spots={spots} format={face.format} />
            {center && ellipse && (
              // 的の帯のどの色の上でも見分けられるよう、背景色の縁を付ける。
              <g
                data-testid="analysis-grouping-ellipse"
                transform={`translate(${center.x} ${-center.y}) rotate(${(-ellipse.angle * 180) / Math.PI})`}
                fill="none"
              >
                {[
                  "stroke-5 stroke-background",
                  "stroke-2 stroke-fuchsia-500",
                ].map((className) => (
                  <ellipse
                    key={className}
                    rx={Math.max(ellipse.major / 2, MIN_ELLIPSE_RADIUS)}
                    ry={Math.max(ellipse.minor / 2, MIN_ELLIPSE_RADIUS)}
                    className={className}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </g>
            )}
          </g>
        </svg>
        {points.map((point, index) => {
          const at = screenOf(layout, bounds, view, point);
          return (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: 点は状態を持たず、順番のほかに区別する値が無い。
              key={index}
              aria-hidden="true"
              data-testid="analysis-grouping-shot"
              className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-background bg-foreground/70"
              style={{ left: at.x, top: at.y }}
            />
          );
        })}
        {centerAt && (
          <svg
            aria-hidden="true"
            data-testid="analysis-grouping-center"
            viewBox="0 0 14 14"
            className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 overflow-visible"
            style={{ left: centerAt.x, top: centerAt.y }}
          >
            <path d="M7 0v14M0 7h14" className="stroke-5 stroke-background" />
            <path d="M7 0v14M0 7h14" className="stroke-3 stroke-fuchsia-500" />
          </svg>
        )}
        {points.length === 0 && (
          <ChartNotice>{t("analysisNoShots")}</ChartNotice>
        )}
      </div>
      <ChartStats stats={stats} />
    </ChartCard>
  );
}
