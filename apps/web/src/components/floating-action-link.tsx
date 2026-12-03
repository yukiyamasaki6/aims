import { Plus } from "lucide-react";
import Link from "next/link";
import type { ComponentProps } from "react";

// 画面の右下に固定する、`Plus`と文字の両端が丸い横長のリンク。呼び出し側は、`ScreenFrame`の子でスクロールの入れ物の外に置き、本文の下の余白を`pb-24`にする。
export function FloatingActionLink({
  children,
  ...props
}: Omit<ComponentProps<typeof Link>, "className">) {
  return (
    <Link
      {...props}
      className="fixed right-6 bottom-6 flex h-14 items-center justify-center gap-2 rounded-full bg-primary px-5 text-primary-foreground shadow-lg transition-colors hover:bg-primary/80"
    >
      <Plus aria-hidden="true" className="size-5" />
      {children}
    </Link>
  );
}
