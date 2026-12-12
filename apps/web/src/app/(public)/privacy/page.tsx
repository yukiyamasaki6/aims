import { LegalPage, legalMetadataOf } from "../legal-page";

export const metadata = legalMetadataOf("privacy");

export default function PrivacyPage() {
  return <LegalPage kind="privacy" requested={null} />;
}
