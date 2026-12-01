begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- プリセットは、公式(owner_idがnull)と自分の個人プリセットだけを読める。
DROP POLICY "select_all_authenticated" ON "public"."preset_rounds";
CREATE POLICY "select_official_or_own" ON "public"."preset_rounds" FOR SELECT TO "authenticated"
    USING ("owner_id" IS NULL OR "owner_id" = auth.uid());

-- 距離は、読めるプリセットに属するものだけを読める。
DROP POLICY "select_all_authenticated" ON "public"."preset_distances";
CREATE POLICY "select_if_preset_readable" ON "public"."preset_distances" FOR SELECT TO "authenticated"
    USING (EXISTS (SELECT 1 FROM "public"."preset_rounds" p WHERE p."id" = "preset_distances"."preset_id"));

commit;
