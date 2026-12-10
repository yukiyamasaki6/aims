// 土台：実行環境から受け取る合図の約束。時刻と通信と見える状態とIDを型として受け取れば、それらに依る振る舞いを偽物でテストできる。
// ブラウザでの実装は browser-signals.ts、テストの偽物は signals-test-helpers.ts にある。

// 時刻と時間の経過。例外: どれも投げない。
export type Clock = {
  now(): number;
  // いまのUTCからの時差(東が正、分。日本は540)。
  utcOffsetMinutes(): number;
  // msの後に1回runを呼ぶ。取り消す関数を返す。
  after(ms: number, run: () => void): () => void;
};

// 通信の可否の読み出しと、通信が戻ったことの通知。
// 例外: どれも投げない。
export type Connectivity = {
  isOffline(): boolean;
  // 通信が戻ったら呼ぶ。購読を解除する関数を返す。
  onOnline(listener: () => void): () => void;
};

// 画面が見える状態になったことの通知。例外: 投げない。
export type Visibility = {
  onVisible(listener: () => void): void;
};

// 新しいID(操作のイベントID、ラウンドと距離のID)の払い出し。例外: 投げない。
export type UniqueIds = {
  next(): string;
};
