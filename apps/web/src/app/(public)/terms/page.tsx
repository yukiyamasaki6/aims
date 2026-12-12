import { TERMS_PATH } from "@/routes";
import { indexedPageMetadataOf } from "../../site";
import { LegalPage, legalMetadataOf } from "../legal-page";

export const metadata = {
  ...legalMetadataOf("terms"),
  ...indexedPageMetadataOf(TERMS_PATH),
};

export default function TermsPage() {
  return <LegalPage kind="terms" requested={null} />;
}
