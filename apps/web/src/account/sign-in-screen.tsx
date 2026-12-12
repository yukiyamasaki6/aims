import Link from "next/link";
import { RETURN_TO_PARAM } from "@/auth-routes";
import { HOME_PATH } from "@/routes";
import { LogoImage } from "@/ui";
import { useAccount } from "./account-context";
import { SignInForm } from "./signin-form";

// 送信時のURLのクエリの遷移元の値(検証しない。検証は手続きが経路の規則で行う)。事前描画を静的に保つため、描画時には読まない。
const readReturnTo = () =>
  new URLSearchParams(window.location.search).get(RETURN_TO_PARAM);

// サインインの画面。ホームへのロゴと、サインインのフォーム。ページのファイルは、これを返すだけにする。
export function SignInScreen() {
  const account = useAccount();
  return (
    <div className="h-full overflow-y-auto">
      <main className="mx-auto flex min-h-full w-full max-w-sm flex-col items-center justify-center gap-4 p-8">
        <SignInForm
          logo={
            <Link href={HOME_PATH}>
              <LogoImage />
            </Link>
          }
          signIn={account.signIn}
          googleSignIn={account.googleSignIn}
          siteKey={account.siteKey}
          readReturnTo={readReturnTo}
        />
      </main>
    </div>
  );
}
