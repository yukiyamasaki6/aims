import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  TeamDetailSkeleton,
  TeamRouteSkeleton,
  TeamsListSkeleton,
} from "./team-skeletons";

const t = translatorFor("teams");

const ROW_IDS = [
  "team-skeleton-row",
  "member-skeleton-row",
  "team-actions-skeleton-row",
  "user-name-skeleton",
  "team-add-skeleton-section",
];
const count = (id: string) => screen.queryAllByTestId(id).length;
const ui = (node: React.ReactNode) =>
  render(node, { wrapper: IntlTestProvider });

describe("スケルトン", () => {
  it("チームの一覧の行の棒を出し、ほかの画面の識別子を持たない", () => {
    // Given

    // When
    ui(<TeamsListSkeleton />);

    // Then
    expect(count("team-skeleton-row")).toBeGreaterThan(0);
    expect(count("member-skeleton-row")).toBe(0);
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

  describe("TeamRouteSkeleton", () => {
    it("/teamsは、ヘッダー「チーム」と、ユーザー名の棒と、行の棒を出す", () => {
      // Given

      // When
      ui(<TeamRouteSkeleton pathname="/teams" />);

      // Then
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        t("title"),
      );
      expect(count("user-name-skeleton")).toBeGreaterThan(0);
      expect(count("team-skeleton-row")).toBeGreaterThan(0);
      expect(screen.queryByRole("link")).toBeNull();
    });

    it("/teams/newは、「戻る」と題「チームに参加」と、区画の形を出す", () => {
      // Given

      // When
      ui(<TeamRouteSkeleton pathname="/teams/new" />);

      // Then
      expect(screen.getByRole("link", { name: t("back") })).toHaveAttribute(
        "href",
        "/teams",
      );
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        t("addTeam"),
      );
      expect(count("team-add-skeleton-section")).toBeGreaterThan(0);
      expect(count("team-skeleton-row")).toBe(0);
    });

    it.each(["/teams/123e4567-e89b-12d3-a456-426614174000", "/teams/_"])(
      "%sは、「戻る」だけで題がなく、メンバーの区画とチーム管理の区画の棒を出す",
      (pathname) => {
        // Given

        // When
        ui(<TeamRouteSkeleton pathname={pathname} />);

        // Then
        expect(
          screen.getByRole("link", { name: t("back") }),
        ).toBeInTheDocument();
        expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
        expect(count("member-skeleton-row")).toBeGreaterThan(0);
        expect(count("team-actions-skeleton-row")).toBeGreaterThan(0);
      },
    );

    it("3つの経路は、識別子の違いで形が違う", () => {
      // Given
      const paths = ["/teams", "/teams/new", "/teams/_"];

      // When
      const shapes = paths.map((pathname) => {
        const { unmount } = ui(<TeamRouteSkeleton pathname={pathname} />);
        const shape = ROW_IDS.map(count).join(",");
        unmount();
        return shape;
      });

      // Then
      expect(new Set(shapes).size).toBe(3);
    });

    it.each(["/teams", "/teams/new", "/teams/_"])(
      "%sは、読み込み中の読み上げの箱に包まれ、「チームに参加」の右下のリンクを出さない",
      (pathname) => {
        // Given

        // When
        ui(<TeamRouteSkeleton pathname={pathname} />);

        // Then
        expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
        expect(screen.getByRole("status")).toHaveTextContent(t("loading"));
        expect(screen.queryByRole("link", { name: t("addTeam") })).toBeNull();
      },
    );
  });
});
