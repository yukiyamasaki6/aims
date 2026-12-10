import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { AuthFailureKind } from "@/session";
import type { FieldErrorKinds } from "./flow";
import { useAuthTexts } from "./use-auth-texts";

const t = translatorFor("auth");

// 語彙の全ての値。型の網羅は、下の`satisfies`と、欠けを型の誤りにする`Exhaustive`で確かめる。
const FAILURE_KINDS = [
  "offline",
  "unreachable",
  "code_expired",
  "rate_limited",
  "captcha_failed",
  "email_exists",
  "same_email",
  "google_auth_failed",
  "google_unlink_failed",
  "google_only_address",
  "google_link_taken",
  "soleTeamAdmin",
  "other",
] as const satisfies readonly AuthFailureKind[];

const FIELD_ERROR_KINDS = {
  email: ["required", "invalidFormat"],
  code: ["required", "expiredOrInvalid"],
  currentCode: ["required", "expiredOrInvalid"],
  newCode: ["required", "expiredOrInvalid"],
  captcha: ["incomplete"],
} as const satisfies {
  [Field in keyof FieldErrorKinds]: readonly FieldErrorKinds[Field][];
};

type Exhaustive<Listed, All> = [All] extends [Listed] ? true : never;
const failureKindsCovered: Exhaustive<
  (typeof FAILURE_KINDS)[number],
  AuthFailureKind
> = true;
const fieldKindsCovered: {
  [Field in keyof FieldErrorKinds]: Exhaustive<
    (typeof FIELD_ERROR_KINDS)[Field][number],
    FieldErrorKinds[Field]
  >;
} = {
  email: true,
  code: true,
  currentCode: true,
  newCode: true,
  captcha: true,
};

function renderTexts() {
  return renderHook(() => useAuthTexts(), { wrapper: IntlTestProvider }).result
    .current;
}

describe("失敗と入力の誤りの文言", () => {
  it("失敗の種類の全てに、文言の一覧の文がある", () => {
    // Given
    const texts = renderTexts();

    // When
    const found = FAILURE_KINDS.map((kind) => texts.failure(kind));

    // Then
    expect(failureKindsCovered).toBe(true);
    expect(found).toEqual(FAILURE_KINDS.map((kind) => t(`failure.${kind}`)));
    expect(found.every((text) => text !== "")).toBe(true);
  });

  it("欄ごとの入力の誤りの種類の全てに、文言の一覧の文がある", () => {
    // Given
    const texts = renderTexts();

    // When
    const found = Object.entries(FIELD_ERROR_KINDS).flatMap(([field, kinds]) =>
      kinds.map((kind) =>
        texts.fieldError(field as keyof FieldErrorKinds, kind as never),
      ),
    );

    // Then
    expect(Object.values(fieldKindsCovered).every(Boolean)).toBe(true);
    expect(found).toHaveLength(9);
    expect(found.every((text) => typeof text === "string" && text !== "")).toBe(
      true,
    );
  });

  it("種類が無いときは、文言も無い", () => {
    // Given
    const texts = renderTexts();

    // When
    const results = [
      texts.failure(null),
      texts.screenError(null, undefined),
      texts.fieldError("email", undefined),
    ];

    // Then
    expect(results).toEqual([null, null, undefined]);
  });

  it("画面の全体のエラーは、失敗とチェックの失敗を同じ段落に続けて並べる", () => {
    // Given
    const texts = renderTexts();

    // When
    const text = texts.screenError("offline", "incomplete");

    // Then
    expect(text).toBe(
      t("failure.offline") + t("fieldError.captcha.incomplete"),
    );
  });
});
