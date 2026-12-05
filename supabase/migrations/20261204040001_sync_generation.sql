begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 同期の世代。サーバーの値が端末の写しと食い違う形で置き換わったことを、端末へ知らせる値で、0か1行である。
-- 行が無ければ、置き換えていない。行の追加と値の変更は、運営者がSQLで行う(recovery/README.md)。
CREATE TABLE "public"."sync_generation" (
    "id" boolean DEFAULT true NOT NULL,
    "generation" uuid NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "sync_generation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sync_generation_single_row" CHECK ("id")
);

ALTER TABLE "public"."sync_generation" OWNER TO "postgres";

ALTER TABLE "public"."sync_generation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "select_all_authenticated" ON "public"."sync_generation" FOR SELECT TO "authenticated"
    USING (true);
GRANT SELECT ("generation") ON TABLE "public"."sync_generation" TO "authenticated";

-- Supabaseの既定権限から、不要な権限を除く。
REVOKE REFERENCES, TRIGGER, TRUNCATE, MAINTAIN ON TABLE "public"."sync_generation" FROM "service_role";

commit;
