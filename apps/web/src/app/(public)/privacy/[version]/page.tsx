import { LegalPage, legalMetadataOf } from "../../legal-page";

export const metadata = legalMetadataOf("privacy");

export default async function PrivacyVersionPage({
  params,
}: {
  params: Promise<{ version: string }>;
}) {
  const { version } = await params;
  return <LegalPage kind="privacy" requested={version} />;
}
