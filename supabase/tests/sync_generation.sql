-- 同期の世代(sync_generation)の行の制約と、行が無い間の書き込みの拒否を確認する。
-- 行がある場合の読み書きの権限と、列の権限は、rls_matrix.sqlで固定する。

begin;

select plan(13);

select is_empty(
  'select * from public.sync_generation',
  'migrationは行を作らない'
);

-- 行が無い間も、anonとauthenticatedは世代を置けず、変えられない。
set local role anon;
select throws_ok(
  $$insert into public.sync_generation (generation) values ('c0000000-0000-4000-8000-000000000001')$$,
  '42501', null, '行が無い間、anonは世代を作れない'
);
select throws_ok(
  $$update public.sync_generation set generation = 'c0000000-0000-4000-8000-000000000001'$$,
  '42501', null, '行が無い間、anonの世代の更新は拒否される'
);
select throws_ok(
  'delete from public.sync_generation',
  '42501', null, '行が無い間、anonの世代の削除は拒否される'
);
set local role authenticated;
select throws_ok(
  $$insert into public.sync_generation (generation) values ('c0000000-0000-4000-8000-000000000001')$$,
  '42501', null, '行が無い間、authenticatedは世代を作れない'
);
select throws_ok(
  $$update public.sync_generation set generation = 'c0000000-0000-4000-8000-000000000001'$$,
  '42501', null, '行が無い間、authenticatedの世代の更新は拒否される'
);
select throws_ok(
  'delete from public.sync_generation',
  '42501', null, '行が無い間、authenticatedの世代の削除は拒否される'
);
reset role;
select is_empty(
  'select * from public.sync_generation',
  '拒否された書き込みの後も、行は無い'
);

-- 管理権限で、復旧の再同期(recovery/scripts/lib/data.sh の resync)と同じ形の文で置き、置き直す。
insert into public.sync_generation (generation) values ('c0000000-0000-4000-8000-000000000001')
on conflict (id) do update set generation = excluded.generation, created_at = now();
insert into public.sync_generation (generation) values ('c0000000-0000-4000-8000-000000000002')
on conflict (id) do update set generation = excluded.generation, created_at = now();
select results_eq(
  'select generation from public.sync_generation',
  $$values ('c0000000-0000-4000-8000-000000000002'::uuid)$$,
  '置き直すと、行は1件のまま新しい世代になる'
);

select throws_ok(
  $$insert into public.sync_generation (id, generation) values (false, 'c0000000-0000-4000-8000-000000000003')$$,
  '23514', null, '別の主キーの2行目は入れられない'
);
select throws_ok(
  $$insert into public.sync_generation (generation) values ('c0000000-0000-4000-8000-000000000003')$$,
  '23505', null, '同じ主キーの2行目は入れられない'
);
select throws_ok(
  'update public.sync_generation set generation = null',
  '23502', null, '世代はnullにできない'
);
select results_eq(
  'select id, generation from public.sync_generation',
  $$values (true, 'c0000000-0000-4000-8000-000000000002'::uuid)$$,
  '拒否された書き込みの後も、元の行が残る'
);

select * from finish();

rollback;
