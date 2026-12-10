import { describe, expect, it } from "vitest";
import { googleIdentityOf } from "./account-summary";

type IdentityRecord = Parameters<typeof googleIdentityOf>[0][number];

const email: IdentityRecord = {
  id: "identity-email",
  provider: "email",
  email: "archer@example.test",
};
const google: IdentityRecord = {
  id: "identity-google",
  provider: "google",
  email: "archer@gmail.example.test",
};
const secondGoogle: IdentityRecord = {
  ...google,
  id: "identity-google-2",
};

describe("googleIdentityOf", () => {
  it("行に示すGoogleの手段を、identitiesから選ぶ(複数なら最初の1つ)", () => {
    // Given
    // When
    const results = [
      [email],
      [email, google],
      [google, secondGoogle],
      [email, { ...email, provider: "github" }],
      [],
    ].map((identities) => googleIdentityOf(identities));

    // Then
    expect(results).toEqual([
      null,
      { id: "identity-google", email: "archer@gmail.example.test" },
      { id: "identity-google", email: "archer@gmail.example.test" },
      null,
      null,
    ]);
  });
});
