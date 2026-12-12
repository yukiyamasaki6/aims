-- コード参加・発行・無効化の結果と副作用。認可の組合せはrpc_matrix.sqlで確認する。
begin;
select no_plan();

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
 select ('ad000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$$;
insert into auth.users (id) select pg_temp.id(n) from generate_series(1, 6) n;
update public.users set name = 'member' where id in (select pg_temp.id(n) from generate_series(1,6) n where n <> 5);
insert into public.rounds (id, name, date, format, bow_type, status, disabled_at)
select pg_temp.id(n), 'invite test', '2026-12-11', 'outdoor', 'recurve',
 case when n = 13 then 'completed' else 'in_progress' end,
 case when n = 14 then now() end from generate_series(10, 19) n;
insert into public.round_owners (round_id, user_id, shooter_number)
select pg_temp.id(n), pg_temp.id(1), 1 from generate_series(10, 17) n;
insert into public.round_owners (round_id, user_id) values (pg_temp.id(11), pg_temp.id(2)), (pg_temp.id(18), pg_temp.id(5));
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
values (pg_temp.id(100), pg_temp.id(10), 'a', 70, 12, 3, 'a1000000-0000-0000-0000-000000000001');
insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
values (pg_temp.id(10), pg_temp.id(100), 1, 1, 2, '9', 9);

create function pg_temp.act(n integer) returns void language sql as $$
 select set_config('request.jwt.claim.sub', pg_temp.id(n)::text, true)
$$;
create function pg_temp.state(n integer) returns jsonb language sql security definer as $$
 select jsonb_build_array(
 (select coalesce(jsonb_agg(to_jsonb(o) order by user_id), '[]') from public.round_owners o where round_id = pg_temp.id(n)),
 (select coalesce(jsonb_agg(to_jsonb(e) order by seq), '[]') from public.round_owner_events e where round_id = pg_temp.id(n)),
 (select coalesce(jsonb_agg(to_jsonb(s) order by distance_id, end_number, shot_number), '[]') from public.shots s where round_id = pg_temp.id(n)))
$$;
create temp table kept (label text primary key, data jsonb);
grant all on kept to authenticated;

set local role authenticated;
select pg_temp.act(1);
insert into kept values ('before_issue', pg_temp.state(10));
select matches((public.issue_round_invite_code(pg_temp.id(10), 86400)).code, '^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}$', '所有者がコードなしのラウンドへ発行でき、発行値は12文字のCrockford Base32である');
select is((select expires_at from public.round_invites where round_id = pg_temp.id(10)), now() + make_interval(secs => 86400), '期限は、発行の時刻に渡した秒数を足した日時になる');
select is(pg_temp.state(10), (select data from kept where label = 'before_issue'), '発行は番号・作成日時・所有者・履歴・矢を変更しない');
insert into kept select 'issued_code', to_jsonb(code) from public.round_invites where round_id = pg_temp.id(10);
select throws_ok('select public.issue_round_invite_code(pg_temp.id(10), 86400)', '23505', null, '期限内のコードがある間は再発行しない(主キーの違反)');
select is((select to_jsonb(code) from public.round_invites where round_id = pg_temp.id(10)), (select data from kept where label = 'issued_code'), '再発行の拒否で既存値が変わらない');
select pg_temp.act(2);
insert into kept values ('issued_11', to_jsonb(public.issue_round_invite_code(pg_temp.id(11), 3600)));
select matches((select data ->> 'code' from kept where label = 'issued_11'), '^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}$', '作成者以外の共同所有者も発行できる');
select is((select data from kept where label = 'issued_11'), (select jsonb_build_object('code', code, 'expires_at', expires_at) from public.round_invites where round_id = pg_temp.id(11)), '発行の戻り値は、保存したコードと期限に一致する');


-- スキーマ違反はRPCの検査より下の表制約でも拒否する。
reset role;
select throws_ok('insert into public.round_invites (round_id,code,expires_at) select pg_temp.id(12),code,now() + interval ''1 day'' from public.round_invites where round_id=pg_temp.id(10)','23505',null,'別ラウンドで有効コードを重複させない');
select throws_ok('insert into public.round_invites (round_id,code,expires_at) values (pg_temp.id(10),''ABCDEFGHJKMQ'',now() + interval ''1 day'')','23505',null,'同じラウンドへ2行目を作れない');
select throws_ok('insert into public.round_invites (round_id,code,expires_at) values (pg_temp.id(999),''ABCDEFGHJKMQ'',now() + interval ''1 day'')','23503',null,'存在しないラウンドのコードを保存しない');
select throws_ok('insert into public.round_invites (round_id,code) values (pg_temp.id(12),''ABCDEFGHJKMQ'')','23502',null,'期限のないコードを保存しない');
set local role authenticated;
-- 失効後の別コードとの比較を乱数の値に依存させない。
reset role;
update public.round_invites set code='0123456789AB' where round_id=pg_temp.id(10);
update kept set data=to_jsonb('0123456789AB'::text) where label='issued_code';
set local role authenticated;

-- 同じコードで、共通チームも所属チームもない利用者が参加する。
select pg_temp.act(3);
select is(public.join_round((select data #>> '{}' from kept where label = 'issued_code')), pg_temp.id(10), '共通チームなしでコード参加しラウンドIDを受け取る');
select pg_temp.act(4);
select is(public.join_round((select data #>> '{}' from kept where label = 'issued_code')), pg_temp.id(10), '同じコードを別の利用者も使える');
reset role;
select results_eq(
 $$select user_id, shooter_number from public.round_owners where round_id = pg_temp.id(10) and user_id in (pg_temp.id(3),pg_temp.id(4)) order by user_id$$,
 $$values (pg_temp.id(3), null::bigint), (pg_temp.id(4), null::bigint)$$,
 '参加者の所有者行は各1件で、初期番号はnull');
select results_eq(
 $$select user_id, author_id, type from public.round_owner_events where round_id = pg_temp.id(10) order by seq$$,
 $$values (pg_temp.id(3),pg_temp.id(3),'ADDED'::text), (pg_temp.id(4),pg_temp.id(4),'ADDED'::text)$$,
 '参加のADDEDは対象も操作者も本人になる');
set local role authenticated;
select pg_temp.act(3);
select public.set_round_owner_number(pg_temp.id(10), pg_temp.id(3), 2);
insert into kept values ('before_repeat', pg_temp.state(10));
select is(public.join_round((select data #>> '{}' from kept where label = 'issued_code')), pg_temp.id(10), '番号のある既存所有者が再入力しても成功する');
select is(pg_temp.state(10), (select data from kept where label = 'before_repeat'), '再入力で割当済み番号・created_at・履歴・矢を変えない');
select public.leave_round(pg_temp.id(10));
select is((select count(*) from public.round_invites where round_id=pg_temp.id(10)), 0::bigint, '脱退後は有効コードを照会できない');
insert into kept values ('before_rejoin', pg_temp.state(10));
select is(public.join_round((select data #>> '{}' from kept where label = 'issued_code')), pg_temp.id(10), '脱退した本人が同じ有効コードで再参加できる');
reset role;
select is((select shooter_number from public.round_owners where round_id = pg_temp.id(10) and user_id = pg_temp.id(3)), null::bigint, '再参加の番号はnullに戻る');
select is((select count(*) from public.round_owner_events where round_id = pg_temp.id(10) and user_id = pg_temp.id(3) and type = 'ADDED'), 2::bigint, '再参加でADDEDを1件追記する');
select is(pg_temp.state(10) -> 2, (select data -> 2 from kept where label = 'before_rejoin'), '再参加でも記録済みの矢を変更しない');

-- 発行の判定順と、完了・削除済みコードの照合。
insert into public.round_invites (round_id, code, expires_at) values
 (pg_temp.id(13), '0123456789AC', now() + interval '1 day'), (pg_temp.id(14), '0123456789AD', now() + interval '1 day'), (pg_temp.id(18), '0123456789AE', now() + interval '1 day');
set local role authenticated;
select pg_temp.act(3);
select is(public.join_round('0123456789AC'), pg_temp.id(13), '完了ラウンドにも参加できる');
select throws_ok('select public.issue_round_invite_code(pg_temp.id(999), 3600)', 'PT403', 'issue_round_invite_code_forbidden', 'サーバーにないラウンドは、所有者でない場合と同じPT403になる');
select throws_ok('select public.issue_round_invite_code(pg_temp.id(14), 3600)', 'PT403', 'issue_round_invite_code_forbidden', '削除済みでも非所有者はforbiddenになる');
select throws_ok('select public.delete_round_invite_code(pg_temp.id(999))', 'PT403', 'delete_round_invite_code_forbidden', '無効化も、サーバーにないラウンドはPT403になる');
select throws_ok('select public.delete_round_invite_code(pg_temp.id(14))', 'PT403', 'delete_round_invite_code_forbidden', '無効化も、非所有者はPT403になる');
select pg_temp.act(1);
select is((select count(*) from public.round_invites where round_id = pg_temp.id(14)), 1::bigint, '削除済みのラウンドのコードも、所有者の読み取りでは行として見える(照会・参加が無効にする)');
select pg_temp.act(5);
select throws_ok('select public.issue_round_invite_code(pg_temp.id(18), 3600)', 'PT409', 'round_invite_issuer_unnamed', '名前なしは既存コードより先に拒否する');
select throws_ok('select public.join_round(''unregistered'')', 'PT409', 'round_joiner_unnamed', '参加はコード照会より先に名前なしを拒否する');
select throws_ok('select public.join_round(''0123456789AC'')', 'PT409', 'round_joiner_unnamed', '有効コードでも名前なしの参加を拒否する');
update public.users set name = 'new member' where id = pg_temp.id(5);
select is(public.join_round('0123456789AC'), pg_temp.id(13), '名前設定後は同じコードで参加できる');

-- 無効化は所有権に影響せず、表示中と別のコードでも、行を消す(古い画面の無効化は新しいコードも消す)。
select pg_temp.act(1);
insert into kept values ('before_delete', pg_temp.state(10));
select public.delete_round_invite_code(pg_temp.id(10));
select is((select count(*) from public.round_invites where round_id = pg_temp.id(10)), 0::bigint, '無効化でコードを消す');
select public.delete_round_invite_code(pg_temp.id(10));
select is(pg_temp.state(10), (select data from kept where label='before_delete'), 'コードなしの無効化は無変更で成功し、参加済み所有者・番号・履歴を変えない');
select matches((public.issue_round_invite_code(pg_temp.id(10), 3600)).code, '^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}$', '無効化後に新しいコードを発行できる');
reset role;
-- 乱数の偶然の再生成と独立に、異なる新値を明示する。
update public.round_invites set code='ABCDEFGHJKMN' where round_id=pg_temp.id(10);
set local role authenticated;
select pg_temp.act(6);
insert into kept values ('before_unmatched', pg_temp.state(10));
select throws_ok('select public.join_round(''unregistered'')', 'PT409', 'round_invite_code_unmatched', '未登録コードは不一致になる');
select throws_ok('select public.join_round((select data #>> ''{}'' from kept where label=''issued_code''))', 'PT409', 'round_invite_code_unmatched', '失効コードも同じ不一致になる');
select throws_ok('select public.join_round(''0123456789AD'')', 'PT409', 'round_invite_code_unmatched', '削除済みラウンドのコードも同じ不一致になる');
select is(pg_temp.state(10), (select data from kept where label='before_unmatched'), '不一致で所有者・履歴・矢は変わらない');
select is(public.join_round('ABCDEFGHJKMN'), pg_temp.id(10), '新しいコードで参加できる');

-- 履歴の障害を注入し、所有者追加と履歴の原子性を確認する。
reset role;
insert into public.round_invites (round_id, code, expires_at) values (pg_temp.id(16), 'ABCDEFGHJKMP', now() + interval '1 day');
create function pg_temp.fail_owner_event() returns trigger language plpgsql as $$
begin raise exception 'injected_history_failure' using errcode='PT500'; end $$;
create trigger fail_owner_event before insert on public.round_owner_events for each row execute function pg_temp.fail_owner_event();
set local role authenticated;
select pg_temp.act(3);
insert into kept values ('before_failure', pg_temp.state(16));
select throws_ok('select public.join_round(''ABCDEFGHJKMP'')', 'PT500', 'injected_history_failure', '履歴の書込み失敗を呼出し元に返す');
select is(pg_temp.state(16), (select data from kept where label='before_failure'), '履歴失敗時は所有者の追加もロールバックする');
reset role;
drop trigger fail_owner_event on public.round_owner_events;

reset role;
delete from public.rounds where id=pg_temp.id(16);
select is((select count(*) from public.round_invites where round_id=pg_temp.id(16)),0::bigint,'ラウンドの物理削除でコードも連鎖削除する');
-- 参加の前の照会。所有者の追加の順はIDの順と逆の組と、同じ時刻の組を含む。照会する21番は名前もチームも持たない。
reset role;
insert into auth.users (id) select pg_temp.id(n) from generate_series(21, 24) n;
update public.users set name = 'owner-' || right(id::text, 2) where id in (select pg_temp.id(n) from generate_series(22, 24) n);
insert into public.rounds (id, name, date, format, bow_type, status) values
 (pg_temp.id(20), 'preview round', '2026-10-01', 'outdoor', 'recurve', 'in_progress'),
 (pg_temp.id(25), 'done round', '2026-10-02', 'indoor', 'recurve', 'completed'),
 (pg_temp.id(26), '', '2026-10-03', 'outdoor', 'recurve', 'in_progress');
insert into public.round_owners (round_id, user_id, created_at) values
 (pg_temp.id(20), pg_temp.id(24), '2026-10-01 09:00+09'),
 (pg_temp.id(20), pg_temp.id(23), '2026-10-01 10:00+09'),
 (pg_temp.id(20), pg_temp.id(22), '2026-10-01 10:00+09'),
 (pg_temp.id(25), pg_temp.id(22), '2026-10-02 09:00+09'),
 (pg_temp.id(26), pg_temp.id(22), '2026-10-03 09:00+09');
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
values (pg_temp.id(101), pg_temp.id(20), 'a', 70, 12, 3, 'a1000000-0000-0000-0000-000000000001');
insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
values (pg_temp.id(20), pg_temp.id(101), 1, 1, 1, '9', 9);
insert into public.round_invites (round_id, code, expires_at) values
 (pg_temp.id(20), 'ABCDEFGHJKMR', now() + interval '1 day'), (pg_temp.id(25), 'ABCDEFGHJKMS', now() + interval '1 day'), (pg_temp.id(26), 'ABCDEFGHJKMT', now() + interval '1 day');
insert into public.teams (id, name) values (pg_temp.id(201), 'other kind');
insert into public.team_members (team_id, user_id, role) values (pg_temp.id(201), pg_temp.id(22), 'admin');
insert into public.team_invites (team_id, code) values (pg_temp.id(201), 'ABCDEFGHJKMV');
create function pg_temp.invite(n integer) returns text language sql security definer as $$
 select code from public.round_invites where round_id = pg_temp.id(n)
$$;
insert into kept values ('before_lookup', pg_temp.state(20));

set local role authenticated;
select pg_temp.act(21);
select results_eq(
 $$select name, date, owner_names from public.lookup_round_invite('ABCDEFGHJKMR')$$,
 $$values ('preview round', '2026-10-01'::date, array['owner-24', 'owner-22', 'owner-23'])$$,
 '名前もチームも持たない利用者が、名前・日付・所有者名(追加の順、同時刻はIDの順)の1行を受け取る');
select results_eq(
 $$select name, date, owner_names from public.lookup_round_invite('ABCDEFGHJKMS')$$,
 $$values ('done round', '2026-10-02'::date, array['owner-22'])$$,
 '完了したラウンドの招待も照会できる');
select results_eq(
 $$select name, date, owner_names from public.lookup_round_invite('ABCDEFGHJKMT')$$,
 $$values ('', '2026-10-03'::date, array['owner-22'])$$,
 '名前が空のラウンドの招待も照会できる');
select is(
 array[
  (select count(*) from public.rounds where id = pg_temp.id(20)),
  (select count(*) from public.shots where round_id = pg_temp.id(20)),
  (select count(*) from public.round_owners where round_id = pg_temp.id(20)),
  (select count(*) from public.round_invites)
 ],
 array[0, 0, 0, 0]::bigint[],
 '照会した後も、ラウンド・矢・所有者・招待コードは読めない');
select is(pg_temp.state(20), (select data from kept where label = 'before_lookup'), '照会は所有者・履歴・矢を変えない');
select is(pg_temp.invite(20), 'ABCDEFGHJKMR', '照会は招待コードを変えない');

select throws_ok($$select * from public.lookup_round_invite('unregistered')$$, 'PT409', 'round_invite_code_unmatched', '照会: 未登録のコードは不一致になる');
select throws_ok($$select * from public.lookup_round_invite('')$$, 'PT409', 'round_invite_code_unmatched', '照会: 空文字は不一致になる');
select throws_ok($$select * from public.lookup_round_invite('abcdefghjkmr')$$, 'PT409', 'round_invite_code_unmatched', '照会: 小文字にした有効なコードは不一致になる');
select throws_ok($$select * from public.lookup_round_invite('ABCDEFGHJKMV')$$, 'PT409', 'round_invite_code_unmatched', '照会: チームの有効な招待コードは不一致になる');
select pg_temp.act(22);
select public.delete_round_invite_code(pg_temp.id(20));
select pg_temp.act(21);
select throws_ok($$select * from public.lookup_round_invite('ABCDEFGHJKMR')$$, 'PT409', 'round_invite_code_unmatched', '照会: 無効化したコードは不一致になる');
reset role;
update public.rounds set disabled_at = now() where id = pg_temp.id(25);
set local role authenticated;
select pg_temp.act(21);
select throws_ok($$select * from public.lookup_round_invite('ABCDEFGHJKMS')$$, 'PT409', 'round_invite_code_unmatched', '照会: 削除済みラウンドのコードは不一致になる');

-- 有効期限。期限ちょうどは切れとし、期限切れの行は読み取り・照会・参加で無効、再発行で置き換わる。
reset role;
update public.round_invites set expires_at = now() where round_id = pg_temp.id(26);
set local role authenticated;
select pg_temp.act(22);
select is((select count(*) from public.round_invites where round_id = pg_temp.id(26)), 0::bigint, '期限切れのコードは、所有者にも読めない');
select throws_ok($$select * from public.lookup_round_invite('ABCDEFGHJKMT')$$, 'PT409', 'round_invite_code_unmatched', '期限切れのコードは、照会で不一致になる');
select throws_ok($$select public.join_round('ABCDEFGHJKMT')$$, 'PT409', 'round_invite_code_unmatched', '期限切れのコードは、参加で不一致になる');
select matches((public.issue_round_invite_code(pg_temp.id(26), 3600)).code, '^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}$', '期限切れのコードがあっても、再発行できる');
select is((select count(*) from public.round_invites where round_id = pg_temp.id(26)), 1::bigint, '再発行は、期限切れの行を消して新しい行を1行だけ残す');
select is((select expires_at from public.round_invites where round_id = pg_temp.id(26)), now() + make_interval(secs => 3600), '再発行の期限は、渡した秒数から決まる');
select public.delete_round_invite_code(pg_temp.id(26));
select throws_ok('select public.issue_round_invite_code(pg_temp.id(26), null)', '23502', null, 'ラウンドの無期限(null)は列の制約が拒否する');

-- 期限の計算。30日間の秒数でも、渡した秒数を足した日時になる。
select pg_temp.act(1);
select public.delete_round_invite_code(pg_temp.id(10));
select public.issue_round_invite_code(pg_temp.id(10), 2592000);
select is((select expires_at from public.round_invites where round_id = pg_temp.id(10)), now() + interval '30 days', '期限は、30日間の秒数を足した日時になる');

-- 発行の判定順の後も、既存のコードと期限は変わらない。名前のない唯一の所有者(7番のラウンド)は、期限内のコードがあっても名前の条件で先に拒否される。
reset role;
insert into auth.users (id) values (pg_temp.id(7));
insert into public.round_owners (round_id, user_id) values (pg_temp.id(19), pg_temp.id(7));
insert into public.round_invites (round_id, code, expires_at) values (pg_temp.id(19), 'ABCDEFGHJKMW', now() + interval '2 hours');
set local role authenticated;
select pg_temp.act(7);
select throws_ok('select public.issue_round_invite_code(pg_temp.id(19), 3600)', 'PT409', 'round_invite_issuer_unnamed', '名前なしの所有者は、期限内のコードがあっても名前の条件で先に拒否される');
select pg_temp.act(7);
select is((select code || ',' || (expires_at = now() + interval '2 hours')::text from public.round_invites where round_id = pg_temp.id(19)), 'ABCDEFGHJKMW,true', '拒否した発行は、既存のコードと期限を変えない');

-- 期限の境界。ラウンドごとに、期限切れ(過去・ちょうど)と有効(直後)の結果を、読み取り・照会・参加・発行で確認する。
create function pg_temp.run(p_actor integer, p_sql text) returns text language plpgsql as $$
begin
  perform pg_temp.act(p_actor);
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || case when sqlerrm ~ '^[a-z0-9_]+$' then ' ' || sqlerrm else '' end;
end;
$$;
create function pg_temp.val(p_actor integer, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.act(p_actor);
  execute p_sql into v;
  return v;
end;
$$;

reset role;
insert into public.rounds (id, name, date, format, bow_type) values (pg_temp.id(30), 'expiry', '2026-12-11', 'outdoor', 'recurve');
insert into public.round_owners (round_id, user_id, shooter_number) values (pg_temp.id(30), pg_temp.id(1), 1);
insert into public.round_invites (round_id, code, expires_at) values (pg_temp.id(30), 'ABCDEFGHJKM1', now() - interval '1 hour');
set local role authenticated;
select is(
 array[
  pg_temp.val(1, $$select count(*) from public.round_invites where round_id = pg_temp.id(30)$$),
  pg_temp.run(6, $$select * from public.lookup_round_invite('ABCDEFGHJKM1')$$),
  pg_temp.run(6, $$select public.join_round('ABCDEFGHJKM1')$$),
  pg_temp.val(1, $$select count(*) from public.round_owners where round_id = pg_temp.id(30)$$),
  pg_temp.val(1, $$select count(*) from public.round_owner_events where round_id = pg_temp.id(30)$$),
  pg_temp.run(1, $$select public.issue_round_invite_code(pg_temp.id(30), 3600)$$),
  pg_temp.val(1, $$select count(*) from public.round_invites where round_id = pg_temp.id(30)$$),
  pg_temp.val(1, $$select (expires_at = now() + interval '1 hour')::text from public.round_invites where round_id = pg_temp.id(30)$$)
 ],
 array['0', 'PT409 round_invite_code_unmatched', 'PT409 round_invite_code_unmatched', '1', '0', 'ok', '1', 'true'],
 '期限が過去のコードは、所有者にも読めず、照会と参加は区別のない不一致で所有を増やさず、発行は古い行を消して新しい期限の1行にする');

reset role;
insert into public.rounds (id, name, date, format, bow_type) values (pg_temp.id(31), 'expiry', '2026-12-11', 'outdoor', 'recurve');
insert into public.round_owners (round_id, user_id, shooter_number) values (pg_temp.id(31), pg_temp.id(1), 1);
insert into public.round_invites (round_id, code, expires_at) values (pg_temp.id(31), 'ABCDEFGHJKM2', now());
set local role authenticated;
select is(
 array[
  pg_temp.val(1, $$select count(*) from public.round_invites where round_id = pg_temp.id(31)$$),
  pg_temp.run(6, $$select * from public.lookup_round_invite('ABCDEFGHJKM2')$$),
  pg_temp.run(6, $$select public.join_round('ABCDEFGHJKM2')$$),
  pg_temp.val(1, $$select count(*) from public.round_owners where round_id = pg_temp.id(31)$$),
  pg_temp.val(1, $$select count(*) from public.round_owner_events where round_id = pg_temp.id(31)$$),
  pg_temp.run(1, $$select public.issue_round_invite_code(pg_temp.id(31), 3600)$$),
  pg_temp.val(1, $$select count(*) from public.round_invites where round_id = pg_temp.id(31)$$),
  pg_temp.val(1, $$select (expires_at = now() + interval '1 hour')::text from public.round_invites where round_id = pg_temp.id(31)$$)
 ],
 array['0', 'PT409 round_invite_code_unmatched', 'PT409 round_invite_code_unmatched', '1', '0', 'ok', '1', 'true'],
 '期限がちょうどのコードは、所有者にも読めず、照会と参加は区別のない不一致で所有を増やさず、発行は古い行を消して新しい期限の1行にする');

reset role;
insert into public.rounds (id, name, date, format, bow_type) values (pg_temp.id(32), 'expiry', '2026-12-11', 'outdoor', 'recurve');
insert into public.round_owners (round_id, user_id, shooter_number) values (pg_temp.id(32), pg_temp.id(1), 1);
insert into public.round_invites (round_id, code, expires_at) values (pg_temp.id(32), 'ABCDEFGHJKM3', now() + interval '1 microsecond');
set local role authenticated;
select is(
 array[
  pg_temp.val(1, $$select concat_ws(',', code, (expires_at = now() + interval '1 microsecond')::text) from public.round_invites where round_id = pg_temp.id(32)$$),
  pg_temp.run(6, $$select * from public.lookup_round_invite('ABCDEFGHJKM3')$$),
  pg_temp.run(1, $$select public.issue_round_invite_code(pg_temp.id(32), 3600)$$),
  pg_temp.val(1, $$select concat_ws(',', code, (expires_at = now() + interval '1 microsecond')::text) from public.round_invites where round_id = pg_temp.id(32)$$),
  pg_temp.run(6, $$select public.join_round('ABCDEFGHJKM3')$$),
  pg_temp.val(1, $$select count(*) from public.round_owners where round_id = pg_temp.id(32)$$)
 ],
 array['ABCDEFGHJKM3,true', 'ok', '23505', 'ABCDEFGHJKM3,true', 'ok', '2'],
 '期限が直後(1マイクロ秒後)のコードは、読め、照会と参加ができ、発行は23505で既存のコードと期限を変えない');
reset role;
select * from finish();
rollback;
