import type { ReactNode } from "react";
import { ContactFooterLink } from "@/contact";
import { LegalFooter } from "@/legal";
import { LogoLink, ScreenFrame } from "@/shell";

// 未ログインでも開く画面(紹介、利用規約、プライバシーポリシー)の共通の枠。
// 紹介画面へ移るロゴだけの、下線の無いヘッダーを固定し、その下で本文とフッター(利用規約、プライバシーポリシー、お問い合わせのリンク)がスクロールする。
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <ScreenFrame leading={<LogoLink />} divider={false}>
      <div className="flex h-full flex-col overflow-y-auto">
        <div className="flex-1">{children}</div>
        <LegalFooter>
          <ContactFooterLink />
        </LegalFooter>
      </div>
    </ScreenFrame>
  );
}
