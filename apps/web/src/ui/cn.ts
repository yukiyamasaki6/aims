import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

// クラス名を条件つきで連結し、Tailwindの衝突するクラスは後のものを採る。
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
