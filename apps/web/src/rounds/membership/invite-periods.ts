import type { InvitePeriods } from "@/invitation";

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

// ラウンドの招待コードの有効期間。無期限はない。
export const ROUND_INVITE_PERIODS: InvitePeriods<number> = {
  options: [
    { id: "hour", seconds: HOUR },
    { id: "day", seconds: DAY },
    { id: "week", seconds: 7 * DAY },
    { id: "month", seconds: 30 * DAY },
  ],
  initialId: "day",
};
