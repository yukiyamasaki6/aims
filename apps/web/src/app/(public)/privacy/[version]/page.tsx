import { LegalPage, legalMetadataOf } from "../../legal-page";

// 版のページは掲載しない(ルートの既定を継ぐ)。過去と未施行の版が検索に出て、現行の文書と誤解されないようにする。
export const metadata = legalMetadataOf("privacy");

export default async function PrivacyVersionPage({
  params,
}: {
  params: Promise<{ version: string }>;
}) {
  const { version } = await params;
  return <LegalPage kind="privacy" requested={version} />;
}
