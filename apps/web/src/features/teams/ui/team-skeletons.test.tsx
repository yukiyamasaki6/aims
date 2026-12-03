import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import {
  TeamAddSkeleton,
  TeamDetailSkeleton,
  TeamsScreenSkeleton,
} from "./team-skeletons";

const count = (id: string) => screen.queryAllByTestId(id).length;
const ui = (node: React.ReactNode) =>
  render(node, { wrapper: IntlTestProvider });

describe("スケルトン", () => {
  it("チームの一覧の画面は、ユーザー名の棒と一覧の行の棒を出し、ほかの画面の識別子を持たない", () => {
    // Given

    // When
    ui(<TeamsScreenSkeleton />);

    // Then
    expect(count("user-name-skeleton")).toBeGreaterThan(0);
    expect(count("team-skeleton-row")).toBeGreaterThan(0);
    expect(count("member-skeleton-row")).toBe(0);
    expect(count("team-add-skeleton-section")).toBe(0);
  });

  it("チームの詳細は、メンバーの区画とチーム管理の区画の棒を出し、ほかの画面の識別子を持たない", () => {
    // Given

    // When
    ui(<TeamDetailSkeleton />);

    // Then
    expect(count("member-skeleton-row")).toBeGreaterThan(0);
    expect(count("team-actions-skeleton-row")).toBeGreaterThan(0);
    expect(count("team-skeleton-row")).toBe(0);
    expect(count("team-add-skeleton-section")).toBe(0);
  });

  it("チームの追加は、加入と作成の区画の棒を出し、ほかの画面の識別子を持たない", () => {
    // Given

    // When
    ui(<TeamAddSkeleton />);

    // Then
    expect(count("team-add-skeleton-section")).toBe(2);
    expect(count("team-skeleton-row")).toBe(0);
    expect(count("member-skeleton-row")).toBe(0);
  });
});
