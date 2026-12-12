import { LegalPage, legalMetadataOf } from "../legal-page";

export const metadata = legalMetadataOf("terms");

export default function TermsPage() {
  return <LegalPage kind="terms" requested={null} />;
}
