import { PRIVACY_PATH } from "@/routes";
import { indexedPageMetadataOf } from "../../site";
import { LegalPage, legalMetadataOf } from "../legal-page";

export const metadata = {
  ...legalMetadataOf("privacy"),
  ...indexedPageMetadataOf(PRIVACY_PATH),
};

export default function PrivacyPage() {
  return <LegalPage kind="privacy" requested={null} />;
}
