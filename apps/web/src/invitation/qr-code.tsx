"use client";

import { useTranslations } from "next-intl";
import { create } from "qrcode";

// 読み取りに要る周囲の余白(モジュールの数)。
const MARGIN = 4;

// URLのQRコード。端末の中で作り、URLを外へ送らない。
export function QrCode({ url }: { url: string }) {
  const t = useTranslations("invitation");
  const { modules } = create(url, { errorCorrectionLevel: "M" });
  const { size } = modules;
  let path = "";
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      if (modules.get(row, column)) path += `M${column} ${row}h1v1h-1z`;
    }
  }
  const width = size + MARGIN * 2;
  return (
    <svg
      role="img"
      aria-label={t("qrLabel")}
      viewBox={`${-MARGIN} ${-MARGIN} ${width} ${width}`}
      shapeRendering="crispEdges"
      className="block size-44 rounded-lg border max-[359px]:size-[158px]"
    >
      <rect x={-MARGIN} y={-MARGIN} width={width} height={width} fill="white" />
      <path d={path} fill="black" />
    </svg>
  );
}
