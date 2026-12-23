import {
  Cloud,
  CloudDrizzle,
  CloudRain,
  createLucideIcon,
  Snowflake,
  Sun,
} from "lucide-react";
import { cn } from "@/ui";
import type { WeatherOption, WindOption } from "../rules";

const WEATHER_ICONS = {
  sunny: Sun,
  cloudy: Cloud,
  light_rain: CloudDrizzle,
  rain: CloudRain,
  snow: Snowflake,
} satisfies Record<WeatherOption, typeof Sun>;

function line(key: string, d: string): ["path", { d: string; key: string }] {
  return ["path", { d, key }];
}
const BOTTOM = line("bottom", "M12.8 19.6A2 2 0 1 0 14 16H2");
const MIDDLE = line("middle", "M17.5 8a2.5 2.5 0 1 1 2 4H2");
const TOP = line("top", "M9.8 4.4A2 2 0 1 1 11 8H2");

// 風の絵は、lucideの`wind`(3本)を土台に、強さに応じて線の本数を変える。弱・中・強は1・2・3本。無は3本に斜めの線を重ねた打ち消しの形(lucideの`wind-off`のように、風が無いことを表す)。
const WIND_ICONS = {
  calm: createLucideIcon("wind-calm", [
    TOP,
    MIDDLE,
    BOTTOM,
    line("calm", "M3 3l18 18"),
  ]),
  weak: createLucideIcon("wind-weak", [MIDDLE]),
  medium: createLucideIcon("wind-medium", [MIDDLE, BOTTOM]),
  strong: createLucideIcon("wind-strong", [TOP, MIDDLE, BOTTOM]),
} satisfies Record<WindOption, typeof Sun>;

// 天気・風の絵。意味は隣の文言が伝えるので、読み上げからは外す。`className`は大きさ(`size-*`)で、既定は`size-4`。
export function WeatherIcon({
  value,
  className = "size-4",
}: {
  value: WeatherOption;
  className?: string;
}) {
  const Icon = WEATHER_ICONS[value];
  return <Icon aria-hidden="true" className={cn("shrink-0", className)} />;
}

export function WindIcon({
  value,
  className = "size-4",
}: {
  value: WindOption;
  className?: string;
}) {
  const Icon = WIND_ICONS[value];
  return <Icon aria-hidden="true" className={cn("shrink-0", className)} />;
}
