import path from "node:path";
import type { NextConfig } from "next";
import { FRAME_REWRITES } from "./src/routes";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
// ローカルSupabase CLIは常に127.0.0.1で公開される。
const isLocalSupabase =
  !!supabaseUrl && new URL(supabaseUrl).hostname === "127.0.0.1";

// git worktreeで複数のpnpm-workspace.yamlが検出され、workspace rootの推測の警告が出るため、チェックアウトをルートとして明示する
// (outputFileTracingRootを指定すれば、Next.jsがturbopack.rootへ同じ値を設定する)。
const monorepoRoot = path.join(import.meta.dirname, "..", "..");

const nextConfig: NextConfig = {
  outputFileTracingRoot: monorepoRoot,
  // ローカルSupabaseは他ホストから直接到達できないため、Next.jsサーバー自身を経由する/supabase-apiに差し替え、実アドレスへrewriteする。
  env: isLocalSupabase
    ? {
        NEXT_PUBLIC_SUPABASE_URL: `http://localhost:${process.env.PORT ?? 3000}/supabase-api`,
      }
    : undefined,
  async rewrites() {
    return {
      afterFiles: [
        // IDを含む画面の経路は、全てのIDで同じ静的な枠へ向け、IDごとのHTMLが生成・永続化されないようにする(経路表から導く)。
        ...FRAME_REWRITES,
        ...(isLocalSupabase
          ? [
              {
                source: "/supabase-api/:path*",
                destination: `${supabaseUrl}/:path*`,
              },
            ]
          : []),
      ],
    };
  },
};

export default nextConfig;
