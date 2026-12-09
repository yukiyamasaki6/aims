"use client";

import { useState } from "react";
import { createGoogleSignIn } from "@/features/auth/application/google-sign-in";
import { createSignIn } from "@/features/auth/application/sign-in";
import { RETURN_TO_PARAM } from "@/features/auth/domain/auth-routes";
import { createSupabaseAuth } from "@/features/auth/infrastructure/supabase-auth";
import { SignInForm } from "@/features/auth/ui/signin-form";
import { createBrowserClock } from "@/lib/clock/infrastructure/browser-clock";
import { createBrowserConnectivity } from "@/lib/connectivity/infrastructure/browser-connectivity";
import { createBrowserPageNavigation } from "@/lib/page-navigation/infrastructure/browser-page-navigation";
import { createClient } from "@/lib/supabase/infrastructure/client";

// 送信時のURLのクエリの遷移元の値(検証しない。検証は手続きが経路の規則で行う)。事前描画を静的に保つため、描画時には読まない。
const readReturnTo = () =>
  new URLSearchParams(window.location.search).get(RETURN_TO_PARAM);

export default function SignInPage() {
  // 画面を開いている間、同じ手続きを保つ。
  const [procedures] = useState(() => {
    const authenticator = createSupabaseAuth(createClient);
    const pageNavigation = createBrowserPageNavigation();
    const connectivity = createBrowserConnectivity();
    return {
      signIn: createSignIn({
        authenticator,
        pageNavigation,
        clock: createBrowserClock(),
        connectivity,
      }),
      googleSignIn: createGoogleSignIn({
        authenticator,
        pageNavigation,
        connectivity,
      }),
    };
  });
  return (
    <SignInForm
      signIn={procedures.signIn}
      googleSignIn={procedures.googleSignIn}
      siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ""}
      readReturnTo={readReturnTo}
    />
  );
}
