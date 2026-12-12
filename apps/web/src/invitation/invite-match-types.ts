// 招待コードの照会と参加の、サーバーに届いた結果。コードに一致する招待が無ければ`matched`が偽。
export type InviteMatch<T> = { matched: true; value: T } | { matched: false };
