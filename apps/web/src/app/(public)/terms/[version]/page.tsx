import { LegalPage, legalMetadataOf } from "../../legal-page";

export const metadata = legalMetadataOf("terms");

export default async function TermsVersionPage({
  params,
}: {
  params: Promise<{ version: string }>;
}) {
  const { version } = await params;
  return <LegalPage kind="terms" requested={version} />;
}
