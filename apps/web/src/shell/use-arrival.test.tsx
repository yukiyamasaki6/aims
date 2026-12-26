import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useArrival } from ".";
import { createFakePageNavigation } from "./fake-page-navigation-test-helpers";

it("useArrivalは、受け取った後に今の画面が別の画面に替わっても、受け取った値を保つ", () => {
  // Given
  const navigation = createFakePageNavigation();
  navigation.arrive("team:a", "Aの内容");
  const { result } = renderHook(() =>
    useArrival<string>(navigation.pageNavigation, "team:a"),
  );

  // When
  act(() => navigation.arrive("team:b", "Bの内容"));

  // Then
  expect(result.current).toBe("Aの内容");
});
