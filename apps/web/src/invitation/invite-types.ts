// 招待コードの表示・発行の値と、照会・参加の結果。純粋な型だけを持つ。

// 発行済みの招待コード。`expiresAt`は期限の日時(ISO 8601)で、無期限はnull。
export type InviteCode = { code: string; expiresAt: string | null };

// 有効期間の選択肢の名前。表示名は文言の`invitation.period`が持つ。
export type InvitePeriodId = "hour" | "day" | "week" | "month" | "unlimited";

// 有効期間の1つの選択肢。`seconds`は発行に渡す秒数で、無期限はnull。
type InvitePeriod<Seconds extends number | null> = {
  id: InvitePeriodId;
  seconds: Seconds;
};

// 有効期間の選択肢と、開いたときに選んでいる選択肢。選択肢を決めるのは、招待する対象の機能である。`Seconds`は、その機能が無期限を選ばせるか(null)で決まる。
export type InvitePeriods<Seconds extends number | null = number | null> = {
  options: readonly InvitePeriod<Seconds>[];
  initialId: InvitePeriodId;
};

// 招待コードの照会と参加の、サーバーに届いた結果。コードに一致する招待が無ければ`matched`が偽。
export type InviteMatch<T> = { matched: true; value: T } | { matched: false };
