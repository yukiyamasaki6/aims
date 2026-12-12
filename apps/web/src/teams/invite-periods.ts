import type { InvitePeriods } from "@/invitation";

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

// チームの招待コードの有効期間。無期限(null)を選べる。
export const TEAM_INVITE_PERIODS: InvitePeriods = {
  options: [
    { id: "hour", seconds: HOUR },
    { id: "day", seconds: DAY },
    { id: "week", seconds: 7 * DAY },
    { id: "month", seconds: 30 * DAY },
    { id: "unlimited", seconds: null },
  ],
  initialId: "week",
};
