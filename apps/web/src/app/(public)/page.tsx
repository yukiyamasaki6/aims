import type { Metadata } from "next";
import { createTranslator } from "next-intl";
import { intlConfig } from "@/i18n";
import { IntroScreen } from "@/introduction";
import { HOME_PATH } from "@/routes";
import { indexedPageMetadataOf, WEBSITE_STRUCTURED_DATA } from "../site";

const t = createTranslator({ ...intlConfig, namespace: "introduction" });

export const metadata: Metadata = {
  ...indexedPageMetadataOf(HOME_PATH),
  title: { absolute: t("pageTitle") },
};

const structuredData = JSON.stringify(WEBSITE_STRUCTURED_DATA);

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json">{structuredData}</script>
      <IntroScreen />
    </>
  );
}
