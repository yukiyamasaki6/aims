-- 一括の取得の関数（owned_round_ids、owned_rounds）の契約と、矢の読み取り範囲の元になる集合を確認する。
--   - 呼び出し元が所有者のラウンドだけを返し、p_idsはその中を絞るだけで読める範囲を広げない
--   - owned_round_idsとprivate.team_roundsの和が、読めるラウンドの集合（自分か、同じチームのメンバーが所有者のラウンド。表の結合で直接書く）と一致する
--   - owned_roundsは呼び出しの問い合わせへ展開される
-- 実行権限と属性はrls_matrix.sqlで固定している。関数は距離と矢を扱わないため、検証データは距離を持たないラウンドにする。

begin;

select plan(19);

create temp table or_id (alias text primary key, id uuid not null);
insert into or_id (alias, id)
select v.alias, ('f0000000-0000-0000-0000-' || lpad(v.n::text, 12, '0'))::uuid
from (values
  ('ME', 1), ('M', 2), ('M2', 3), ('O', 4), ('NU', 5), ('NL', 6), ('N', 7),
  ('MI', 101), ('MC', 102), ('MD', 103), ('CO', 104), ('TI', 105), ('TC', 106), ('T2', 107), ('OC', 108), ('NN', 109),
  ('T_ONE', 201), ('T_TWO', 202), ('T_NL', 203), ('NONE', 999)
) as v (alias, n);
grant select on or_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from or_id where alias = p_alias $$;

-- IDの集合を、別名の順に並べる。別名の無いIDは?で表し、重複は重ねて表す。
create function pg_temp.names(p_ids uuid[]) returns text
language sql stable
as $$
  select coalesce(string_agg(coalesce(i.alias, '?'), ',' order by i.alias), '')
  from unnest(p_ids) as u(id) left join or_id i on i.id = u.id
$$;

create function pg_temp.owned_ids() returns text
language sql stable
as $$ select pg_temp.names(array(select public.owned_round_ids())) $$;

create function pg_temp.owned(p_ids uuid[] default null) returns text
language sql stable
as $$ select pg_temp.names(array(select r.id from public.owned_rounds(p_ids) r)) $$;

create function pg_temp.team_ids() returns text
language sql stable
as $$ select pg_temp.names(array(select distinct v.round_id from private.team_rounds v)) $$;

-- 和集合と読めるラウンドの集合を、「和集合|読める集合」で返す。
create function pg_temp.union_and_readable() returns text
language sql stable
as $$
  select pg_temp.names(array(select public.owned_round_ids() union select v.round_id from private.team_rounds v))
    || '|' || pg_temp.names(array(
      select distinct ro.round_id from public.round_owners ro
      where ro.user_id = auth.uid()
        or exists (
          select 1 from public.team_members mate
          join public.team_members mine on mine.team_id = mate.team_id
          where mate.user_id = ro.user_id and mine.user_id = auth.uid()
        )
    ))
$$;

create function pg_temp.act_as(p_alias text) returns text
language sql
as $$ select set_config('request.jwt.claim.sub', coalesce(pg_temp.id(p_alias)::text, ''), true) $$;

-- explain の結果を文字列で返す。
create function pg_temp.plan_of(p_query text) returns text
language plpgsql
as $$
declare
  v_plan json;
begin
  execute 'explain (format json) ' || p_query into v_plan;
  return v_plan::text;
end;
$$;

insert into auth.users (id) select id from or_id where alias in ('ME', 'M', 'M2', 'O', 'NU', 'NL', 'N');

-- 利用者: MEは呼び出し元。MはチームT_ONE、M2はチームT_TWOの仲間。NUはT_ONEの仲間で、どのラウンドの所有者でもない。
-- NLはT_NLの仲間で、番号を持たない所有者。Oはどのチームにも属さない。Nはチームもラウンドも持たない。
insert into public.teams (id, name) values (pg_temp.id('T_ONE'), 'One'), (pg_temp.id('T_TWO'), 'Two'), (pg_temp.id('T_NL'), 'Numberless');
insert into public.team_members (team_id, user_id, role)
select pg_temp.id(v.team), pg_temp.id(v.usr), v.role
from (values
  ('T_ONE', 'ME', 'admin'), ('T_ONE', 'M', 'member'), ('T_ONE', 'NU', 'member'),
  ('T_TWO', 'M2', 'admin'), ('T_TWO', 'ME', 'member'),
  ('T_NL', 'NL', 'admin'), ('T_NL', 'ME', 'member')
) as v (team, usr, role);

-- ラウンド: MI=MEの入力中、MC=MEの完了、MD=MEの削除済み、CO=MEとOの共同所有の完了、TI=Mの入力中、TC=Mの完了、
-- T2=M2の完了、OC=Oの完了、NN=Oが番号1でNLが番号を持たない所有者の完了。
insert into public.rounds (id, name, date, format, bow_type, status, disabled_at)
select pg_temp.id(v.round), v.round, '2026-10-01', 'outdoor', 'recurve', v.status, case when v.disabled then now() end
from (values
  ('MI', 'in_progress', false), ('MC', 'completed', false), ('MD', 'completed', true), ('CO', 'completed', false),
  ('TI', 'in_progress', false), ('TC', 'completed', false), ('T2', 'completed', false), ('OC', 'completed', false),
  ('NN', 'completed', false)
) as v (round, status, disabled);
insert into public.round_owners (round_id, user_id, shooter_number)
select pg_temp.id(v.round), pg_temp.id(v.usr), v.n
from (values
  ('MI', 'ME', 1), ('MC', 'ME', 1), ('MD', 'ME', 1), ('CO', 'ME', 1), ('CO', 'O', null),
  ('TI', 'M', 1), ('TC', 'M', 1), ('T2', 'M2', 1), ('OC', 'O', 1), ('NN', 'O', 1), ('NN', 'NL', null)
) as v (round, usr, n);

set constraints all immediate;
set constraints all deferred;

set local role authenticated;
select pg_temp.act_as('ME');

select is(
  pg_temp.owned_ids(),
  'CO,MC,MD,MI',
  'owned_round_idsは、入力中・完了・削除済み・共同所有を含む自分が所有者の全ラウンドを返し、仲間や他人のラウンドを返さない'
);

select is(
  pg_temp.owned(),
  'CO,MC,MD,MI',
  'owned_roundsをp_idsなしで呼ぶと、自分が所有者の全ラウンドを返し、仲間の入力中と完了のラウンドを返さない'
);

select set_eq(
  $$select * from public.owned_rounds()$$,
  $$select * from public.rounds where id in (select pg_temp.id(a) from unnest(array['CO', 'MC', 'MD', 'MI']) as a)$$,
  'owned_roundsの各行は、roundsの同じ行と同じ内容である'
);

select is(
  pg_temp.owned(array[pg_temp.id('MC')]),
  'MC',
  'p_idsを渡すと指定したラウンドだけを返し、指定外の自分の入力中は返さない'
);

select is(
  pg_temp.owned(array[pg_temp.id('TC'), pg_temp.id('TI'), pg_temp.id('OC'), pg_temp.id('NONE'), pg_temp.id('MC')]),
  'MC',
  'p_idsに仲間・他人・存在しないラウンドのIDを渡しても、自分が所有者のものだけを返す'
);

select is(pg_temp.owned('{}'::uuid[]), '', 'p_idsが空の配列なら1件も返さない');

select is(
  pg_temp.owned(array[pg_temp.id('MC'), pg_temp.id('MC')]),
  'MC',
  'p_idsに同じIDを重ねても、行は重ならない'
);

select is(pg_temp.owned(array[pg_temp.id('MI')]), 'MI', 'p_idsに指定した自分の入力中のラウンドは返る');

select ok(
  pg_temp.plan_of($$select * from public.owned_rounds() where status = 'in_progress'$$) not like '%"Function Name": "owned_rounds"%'
    and pg_temp.plan_of($$select * from public.owned_rounds() where status = 'in_progress'$$) like '%"Relation Name": "rounds"%',
  'owned_roundsは呼び出しの問い合わせへ展開され、関数のままの走査にならない'
);

select is(
  pg_temp.union_and_readable(),
  'CO,MC,MD,MI,NN,T2,TC,TI|CO,MC,MD,MI,NN,T2,TC,TI',
  '複数のチームに属する所有者: owned_round_idsとteam_roundsの和は読めるラウンドの集合と一致する'
);

select pg_temp.act_as('M');
select is(
  pg_temp.union_and_readable(),
  'CO,MC,MD,MI,TC,TI|CO,MC,MD,MI,TC,TI',
  'チームの仲間: owned_round_idsとteam_roundsの和は読めるラウンドの集合と一致する'
);

select pg_temp.act_as('NU');
select is(
  pg_temp.union_and_readable(),
  'CO,MC,MD,MI,TC,TI|CO,MC,MD,MI,TC,TI',
  '所有ラウンドの無い仲間: owned_round_idsとteam_roundsの和は読めるラウンドの集合と一致する'
);

select pg_temp.act_as('NL');
select is(
  pg_temp.union_and_readable(),
  'CO,MC,MD,MI,NN|CO,MC,MD,MI,NN',
  '番号を持たない所有者: owned_round_idsとteam_roundsの和は読めるラウンドの集合と一致する'
);

select pg_temp.act_as('O');
select is(
  pg_temp.union_and_readable(),
  'CO,NN,OC|CO,NN,OC',
  '所属の無い所有者: owned_round_idsとteam_roundsの和は読めるラウンドの集合と一致する'
);
select is(pg_temp.team_ids(), '', '所属の無い利用者には、team_roundsは空である');

select pg_temp.act_as('N');
select is(pg_temp.union_and_readable(), '|', '所属もラウンドも無い利用者は、どちらも空である');

select pg_temp.act_as(null);
select is(pg_temp.owned_ids() || '|' || pg_temp.owned(), '|', '利用者IDの無い呼び出しは、owned_round_idsもowned_roundsも空である');
select is(pg_temp.team_ids(), '', '利用者IDの無い呼び出しは、team_roundsが空である');
select is(pg_temp.union_and_readable(), '|', '利用者IDの無い呼び出しは、和集合も読めるラウンドも空である');

select * from finish();

rollback;
