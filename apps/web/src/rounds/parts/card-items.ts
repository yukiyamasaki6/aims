// 点数カードの項目の型。ホームは端末の一覧の項目を、履歴は取得した項目を、同じ型で渡す。
import type { LocalRound } from "../ledger";
import type { CategoryOption, WeatherOption, WindOption } from "../rules";

// ラウンド単位の1件。`distances`は射つ順の距離ごとの小計で、`total`はその和。`owned`は自分が所有者か、`deletable`は自分が削除できる(所有者が自分だけ)か、`ownerNames`は所有者の名前(所有者に加わった順)。
export type RoundListItem = LocalRound;

// 距離ごとの小計の1件。距離は、無印の距離で決まっていないときnull。
export type DistanceSubtotal = RoundListItem["distances"][number];

// 距離単位の1件(履歴だけ)。`id`は距離のID、`total`は小計で、`roundId`は属するラウンドのID。区分・天気・風は、属するラウンドの値。
export type DistanceListItem = {
  id: string;
  roundId: string;
  name: string;
  roundDate: string;
  format: string;
  bowType: string;
  category: CategoryOption;
  weather: WeatherOption | null;
  wind: WindOption | null;
  distance: number | null;
  isMarked: boolean;
  total: number;
  ownerNames: string[];
};
