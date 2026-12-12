"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  PRIVACY_PATH,
  privacyVersionPath,
  TERMS_PATH,
  termsVersionPath,
} from "@/routes";
import { buttonVariants, cn, ROW_SEPARATOR_CLASS, SectionHeading } from "@/ui";
import type {
  LegalHistoryEntry,
  LegalKind,
  LegalVersionNotice,
} from "./legal-version";

// 文書の画面の、施行日の後の版の案内と、本文の後の改定履歴。

const PATHS = {
  terms: { current: TERMS_PATH, versionPath: termsVersionPath },
  privacy: { current: PRIVACY_PATH, versionPath: privacyVersionPath },
} as const satisfies Record<
  LegalKind,
  { current: string; versionPath: (version: string) => string }
>;

// リンクの文言は、途中で折り返さない。
const LINK_STYLE = "whitespace-nowrap underline underline-offset-2";
// 改定履歴の行。設定の分類「規約」の行と同じ、行全体が押せるリンクである。
const ROW_LINK_STYLE = cn(buttonVariants({ variant: "ghost", size: "row" }));
// 改定履歴の行を包む要素。行の一覧(ActionRowList)と同じく、行の間だけに線を引く。
const ROW_ITEM_STYLE = cn(ROW_SEPARATOR_CLASS, "flex flex-col");

// 版(`YYYY-MM-DD`)の施行日を「YYYY年M月D日」で示す関数。
function useVersionDate(): (version: string) => string {
  const t = useTranslations("legal");
  return (version) => {
    const [year, month, day] = version
      .split("-")
      .map((part) => String(Number(part)));
    return t("versionDate", { year, month, day });
  };
}

// 施行日の後の版の案内。改定版の画面へ、または現行版の画面へのリンクを添える。主な内容ではないので、枠を付けず施行日と同じ行の見た目にする。案内が無ければ何も出さない。
export function LegalNotice({
  kind,
  notice,
}: {
  kind: LegalKind;
  notice: LegalVersionNotice | null;
}) {
  const t = useTranslations("legal");
  const dateOf = useVersionDate();
  if (notice === null) return null;
  const paths = PATHS[kind];
  const [text, href, linkText] =
    notice.kind === "revision"
      ? [
          t("noticeRevision", { date: dateOf(notice.version) }),
          paths.versionPath(notice.version),
          t("noticeRevisionLink"),
        ]
      : [
          notice.kind === "upcoming"
            ? t("noticeUpcoming", { date: dateOf(notice.version) })
            : t("noticePast"),
          paths.current,
          t("noticeCurrentLink"),
        ];
  return (
    <p>
      {text}{" "}
      <Link href={href} className={LINK_STYLE}>
        {linkText}
      </Link>
    </p>
  );
}

// 本文の後の改定履歴。各版の施行日を、その版へのリンクの行で新しい順に並べ、現行版と未施行の版は施行日の後に印を添え、行の右端に移る先を示す矢印を置く。行が無ければ(版が1つのとき)何も出さない。
export function LegalRevisionHistory({
  kind,
  history,
}: {
  kind: LegalKind;
  history: readonly LegalHistoryEntry[];
}) {
  const t = useTranslations("legal");
  const dateOf = useVersionDate();
  if (history.length === 0) return null;
  const labels = {
    current: t("historyCurrent"),
    upcoming: t("historyUpcoming"),
    past: null,
  };
  return (
    <section className="mt-10 border-t pt-6 text-sm">
      <SectionHeading>{t("historyTitle")}</SectionHeading>
      {/* 版の数が読み上げで分かるよう一覧の要素で並べ、見た目は行の一覧(ActionRowList)と同じにする。 */}
      <ul className="flex flex-col">
        {history.map(({ version, status }) => (
          <li key={version} className={ROW_ITEM_STYLE}>
            <Link
              href={PATHS[kind].versionPath(version)}
              className={ROW_LINK_STYLE}
            >
              {dateOf(version)}
              {labels[status] && (
                <span className="ml-3 text-muted-foreground">
                  {labels[status]}
                </span>
              )}
              <ChevronRight className="ml-auto size-4 shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
