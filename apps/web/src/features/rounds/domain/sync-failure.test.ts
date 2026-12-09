import { describe, expect, it } from "vitest";
import { decideSyncResult } from "./sync-failure";

const NETWORK_FAILURE = {} as const;

describe("失敗の種類による判定", () => {
  describe("RPCの失敗の場合", () => {
    it("認可の拒否(PT403)、今の状態では行えない拒否(PT409)、契約の不一致(PT422)だけを破棄する", () => {
      // Given
      // When
      const decisions = ["PT403", "PT409", "PT422"].map((code) =>
        decideSyncResult({ code }, 0, 1),
      );

      // Then
      expect(decisions).toEqual([
        { type: "discard" },
        { type: "discard" },
        { type: "discard" },
      ]);
    });

    it("それ以外は、SQLSTATEが無いとき(通信の失敗、送れなかったとき)もあるときも再試行する", () => {
      // Given
      // When
      const causes = [{}, { code: "PGRST202" }, { code: "23505" }];
      const decisions = causes.map((failure) =>
        decideSyncResult(failure, 0, 1),
      );

      // Then
      expect(decisions).toEqual(
        causes.map(() => ({ type: "retry", delayMs: 3000 })),
      );
    });
  });
});

describe("decideSyncResult", () => {
  describe("再試行する失敗の場合", () => {
    it("試行の番号に応じてバックオフした待機時間で再試行する", () => {
      // Given
      // When
      const decisions = [0, 1, 2, 3].map((attemptIndex) =>
        decideSyncResult(NETWORK_FAILURE, attemptIndex, 1),
      );

      // Then
      expect(decisions).toEqual([
        { type: "retry", delayMs: 3000 },
        { type: "retry", delayMs: 6000 },
        { type: "retry", delayMs: 12000 },
        { type: "retry", delayMs: 24000 },
      ]);
    });

    it("上限なく再試行し、待機時間は60秒で頭打ちになる", () => {
      // Given
      // When
      const decisions = [4, 5, 20, 100].map((attemptIndex) =>
        decideSyncResult(NETWORK_FAILURE, attemptIndex, 1),
      );

      // Then
      expect(decisions).toEqual([
        { type: "retry", delayMs: 48000 },
        { type: "retry", delayMs: 60000 },
        { type: "retry", delayMs: 60000 },
        { type: "retry", delayMs: 60000 },
      ]);
    });

    it("要求の操作の数によらず、再試行は要求ごと同じ待機時間にする", () => {
      // Given
      // When
      const single = decideSyncResult(NETWORK_FAILURE, 1, 1);
      const batch = decideSyncResult(NETWORK_FAILURE, 1, 5);

      // Then
      expect(batch).toEqual(single);
    });
  });

  describe("破棄する失敗の場合", () => {
    it("1件の要求では、初回でも試行を重ねた後でも、再試行せず破棄する", () => {
      // Given
      // When
      const failure = { code: "PT403" };
      const first = decideSyncResult(failure, 0, 1);
      const afterRetries = decideSyncResult(failure, 5, 1);

      // Then
      expect(first).toEqual({ type: "discard" });
      expect(afterRetries).toEqual({ type: "discard" });
    });

    it("複数件の要求では、単独で拒否された操作だけを破棄するため、切り分ける", () => {
      // Given
      // When
      const failure = { code: "PT422" };
      const decision = decideSyncResult(failure, 0, 3);

      // Then
      expect(decision).toEqual({ type: "isolate" });
    });
  });
});
