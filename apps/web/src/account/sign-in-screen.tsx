import { RETURN_TO_PARAM } from "@/auth-routes";
import { LogoLink, ScreenFrame } from "@/shell";
import { useAccount } from "./account-context";
import { SignInForm } from "./signin-form";

// 呼んだ時点のURLのクエリの遷移元の値(検証しない。検証は、戻った後に経路の規則で行う)。事前描画を静的に保つため、描画時には読まない。
const readReturnTo = () =>
  new URLSearchParams(window.location.search).get(RETURN_TO_PARAM);

// サインインの画面。紹介画面へ移るロゴだけの、下線の無いヘッダーと、サインインのフォーム。ページのファイルは、これを返すだけにする。
export function SignInScreen() {
  const account = useAccount();
  return (
    <ScreenFrame leading={<LogoLink />} divider={false}>
      <div className="h-full overflow-y-auto">
        <main className="mx-auto flex min-h-full w-full max-w-sm flex-col items-center justify-center gap-4 p-8">
          <SignInForm
            signIn={account.signIn}
            googleSignIn={account.googleSignIn}
            siteKey={account.siteKey}
            readReturnTo={readReturnTo}
          />
        </main>
      </div>
    </ScreenFrame>
  );
}
