// データベースへの書き込みの結果。failed: 書き込めなかった(届かなかったときも、サーバーが拒否したときも)。
export type WriteResult = "written" | "failed";
