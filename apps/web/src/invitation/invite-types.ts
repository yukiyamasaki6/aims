// 招待コードの表示と発行の値。純粋な型だけを持つ。

// 発行済みの招待コード。`expiresAt`は期限の日時(ISO 8601)で、無期限はnull。
export type InviteCode = { code: string; expiresAt: string | null };

// 有効期間の選択肢の名前。表示名は文言の`invitation.period`が持つ。
export type InvitePeriodId = "hour" | "day" | "week" | "month" | "unlimited";

// 有効期間の1つの選択肢。`seconds`は発行に渡す秒数で、無期限はnull。
type InvitePeriod = { id: InvitePeriodId; seconds: number | null };

// 有効期間の選択肢と、開いたときに選んでいる選択肢。選択肢を決めるのは、招待する対象の機能である。
export type InvitePeriods = {
  options: readonly InvitePeriod[];
  initialId: InvitePeriodId;
};
