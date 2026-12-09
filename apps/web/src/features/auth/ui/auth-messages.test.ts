import { describe, expect, it } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { AuthFailureKind } from "../domain/auth-failure";

const t = translatorFor("auth");

describe("失敗の種類の文言", () => {
  // 文言そのものを確かめる。Googleの失敗の4種が、確定版の文言を返すこと。
  it.each([
    ["google_auth_failed", "Googleでの認証に失敗しました。"],
    ["google_unlink_failed", "Google認証の解除に失敗しました。"],
    ["google_link_taken", "このGoogleアカウントは既に使用されています。"],
    [
      "google_only_address",
      "このメールアドレスはGoogleアカウントで登録されています。",
    ],
  ] as const satisfies readonly [AuthFailureKind, string][])(
    "Googleの失敗の種類%sは、確定版の文言を返す",
    (kind, expected) => {
      // Given

      // When
      const text = t(`failure.${kind}`);

      // Then
      expect(text).toBe(expected);
    },
  );
});
