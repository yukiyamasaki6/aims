#!/usr/bin/env bash
# 復元の機構(recovery/mechanism.md)を、ローカルのSupabaseの捨てDBで検証する。
# 未適用のmigrationを含むcommitを記録した取得(dump-db.sh)から、取得の版のmigrationだけを準備して(prepare-restore.py)
# 空のDBへ適用し、復元(restore-db.sh)する。取得の時点の状態へ戻ること、取得の後に削除したアカウントが削除の後と同じ状態になること、
# 射手の番号が保たれること、データのある復元先と取り違えを、データを変えずに止めることを確かめる。
# 削除の記録の利用者がチームの唯一の管理者でも、管理者が規則どおりに決まること、
# 削除の記録を適用できないか、適用の後の検査が通らないときは、何も確定しないことを確かめる。
# 復元先のVaultへ先に登録した値が、復元の後も残ることを確かめる。
# 本番・外部サービスは使わない。ローカルのDBの中身は入れ替わり、成否にかかわらず最後にpnpm db:resetで初期状態へ戻す。
# DBの作り直しを減らすため、取得元は2つ(通常の取得と、削除の処理を差し替えた取得)、空の復元先は4つだけ用意する。
# 失敗して何も変えない場合は、1つの空の復元先で続けて確かめる(どれかが書き込むと、以降の前提が崩れるため、そこで打ち切る)。
# CIでは、DBテストのジョブ(.github/workflows/ci.ymlのDB Test)で、verify-checks.shの後に実行する。
#
# 使い方: pnpm db:start の後に recovery/tests/verify-restore.sh(取得と復元の運用スクリプトは recovery/scripts/ にある)
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo_root"

api_url=${VERIFY_API_URL:-http://127.0.0.1:54321}
mailpit_url=${VERIFY_MAILPIT_URL:-http://127.0.0.1:54324}
database_url=${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}
anon_key=$(pnpm --silent exec supabase status -o env | sed -n 's/^ANON_KEY="\(.*\)"$/\1/p')
[[ -n $anon_key ]] || { echo "ローカルのSupabaseが起動していません(pnpm db:start)" >&2; exit 1; }

work=$(mktemp -d)
export DATABASE_URL=$database_url

failures=0
check() { # check <名前> <期待> <実際>
  if [[ $2 == "$3" ]]; then
    echo "ok   $1"
  else
    echo "FAIL $1: 期待 [$2] 実際 [$3]" >&2
    failures=$((failures + 1))
  fi
}

psql_value() {
  psql "$database_url" -X -At -v ON_ERROR_STOP=1 -c "$1"
}

# 更新日時(更新のたびに現在時刻になる列)を除いた、認証とpublicの全ての行の指紋(表ごとに1行)。1回のpsqlで得る。
# 削除の記録を適用した後の状態を比べるときは、1つ目の引数に適用の前からある所有者の変更履歴の操作のIDを渡し、
# 削除の処理が足す行の操作のID、順の連番、受領時刻(実行のたびにサーバーが作る)も除く。
# 2つ目の引数に正規表現を渡すと、内容が当てはまる行を除く(期待値を作れない範囲を、比較から外す)。
snapshot() { # snapshot [操作のIDのSQLの列挙] [除く行の正規表現]
  psql "$database_url" -X -At -v ON_ERROR_STOP=1 -v history="${1-}" -v exclude="${2-}" <<'SQL'
select t || '=' || (xpath('/row/v/text()', query_to_xml(
  'select md5(coalesce(string_agg(x, '','' order by x), '''')) as v from (select ('
  || case when t = 'public.round_owner_events' and :'history' <> ''
       then 'case when event_id in (' || :'history' || ') then to_jsonb(r) - ''updated_at'''
         || ' else to_jsonb(r) - ''updated_at'' - ''event_id'' - ''seq'' - ''created_at'' end'
       else 'to_jsonb(r) - ''updated_at''' end
  || ')::text as x from ' || t || ' r) s'
  || case when :'exclude' <> '' then ' where x !~ ' || quote_literal(:'exclude') else '' end,
  false, true, '')))[1]::text
from (
  select unnest(array['auth.users', 'auth.identities', 'auth.sessions', 'auth.refresh_tokens']) as t
  union all
  select format('public.%I', tablename) from pg_tables where schemaname = 'public'
) as tables
order by t;
SQL
}

# 指定した表の行のうち、条件に合う行の数と、全ての列の内容の指紋。
fingerprint() { # fingerprint <表> <条件のSQL> [<表> <条件のSQL>]...
  while (($# > 0)); do
    psql_value "select '$1=' || count(*) || ':' || md5(coalesce(string_agg(to_jsonb(r)::text, ',' order by to_jsonb(r)::text), ''))
      from $1 r where $2" || return 1
    shift 2
  done
}

# 認証とpublicの全ての表の、行数と内容の指紋(表ごとに1行)。1回のpsqlで得る。
all_rows() {
  psql "$database_url" -X -At -v ON_ERROR_STOP=1 <<'SQL'
select format('%I.%I', schemaname, tablename) || '=' || (xpath('/row/v/text()', query_to_xml(format(
  'select count(*) || '':'' || md5(coalesce(string_agg(to_jsonb(r)::text, '','' order by to_jsonb(r)::text), '''')) as v from %I.%I r',
  schemaname, tablename), false, true, '')))[1]::text
from pg_tables where schemaname in ('public', 'auth') order by 1;
SQL
}

# 認証とpublicの外部キーのうち、参照先の無い行があるものの名前と行数。
orphans() {
  psql "$database_url" -X -qAt -v ON_ERROR_STOP=1 <<'SQL'
select format(
  'select %L, count(*) from %s c where %s and not exists (select 1 from %s p where %s) having count(*) > 0',
  con.conname, con.conrelid::regclass,
  (select string_agg(format('c.%I is not null', a.attname), ' and ')
    from unnest(con.conkey) as k(attnum)
    join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum),
  con.confrelid::regclass,
  (select string_agg(format('p.%I = c.%I', pa.attname, ca.attname), ' and ')
    from unnest(con.conkey, con.confkey) as k(child_attnum, parent_attnum)
    join pg_attribute ca on ca.attrelid = con.conrelid and ca.attnum = k.child_attnum
    join pg_attribute pa on pa.attrelid = con.confrelid and pa.attnum = k.parent_attnum))
from pg_constraint con
where con.contype = 'f' and con.connamespace in ('public'::regnamespace, 'auth'::regnamespace)
\gexec
SQL
}

# 変更の履歴の表へ、復元した行を写した1行を足し、その順が復元した全ての行より後になるかを調べる。
# 表に行が無ければ空になる。
appended_order() { # appended_order <表> <操作のIDと順の連番を除く列>
  psql_value "with added as (
      insert into public.$1 (event_id, $2)
      select gen_random_uuid(), $2 from public.$1 order by seq limit 1
      returning seq)
    select case when seq > last then 'later' else seq || '(復元した最大は' || last || ')' end
    from added, (select max(seq) as last from public.$1) as restored"
}

reset_db() {
  pnpm --silent db:reset >/dev/null 2>&1
}

# 指定したラウンドの、矢と矢の履歴の射手の番号。
shooter_numbers() { # shooter_numbers <ラウンドIDの条件のSQL>
  psql_value "select concat_ws(' / ',
    (select string_agg(distance_id || ':' || end_number || ':' || shot_number || ':' || shooter_number, ',' order by distance_id, end_number, shot_number) from public.shots where round_id $1),
    (select string_agg(event_id || ':' || shooter_number, ',' order by event_id) from public.shot_events where round_id $1))"
}

# 出力は、失敗したときだけ表示する。
run_quietly() {
  if ! "$@" >"$work/command.log" 2>&1; then
    cat "$work/command.log" >&2
    return 1
  fi
}

migration_history_count() {
  if [[ $(psql_value "select to_regclass('supabase_migrations.schema_migrations') is null") == t ]]; then
    echo 0
  else
    psql_value "select count(*) from supabase_migrations.schema_migrations"
  fi
}

# 作業ディレクトリのmigrationを、運用の手順(recovery/mechanism.md)と同じコマンドで適用する。
push_migrations() { # push_migrations <作業ディレクトリ>
  run_quietly pnpm --silent exec supabase db push --workdir "$1" --remote="$database_url" --skip-vault --yes
}

# 復元先を、取得の版のmigrationだけを適用した空の状態にする。
# 初期化(db reset)は、このCI専用のDBを空にするためだけに使う。
reset_empty() { # reset_empty [<取得のディレクトリ> <準備したmigrationのディレクトリ>]
  local backup=${1:-$work/backup} migrations=${2:-$work/backup-migrations}
  echo "-- 空の復元先を用意する"
  run_quietly pnpm --silent exec supabase db reset --workdir "$work/empty" --no-seed
  check "適用の前の復元先に、migration履歴の行が無い" 0 "$(migration_history_count)"
  check "適用の前の復元先に、アプリの表が無い" t \
    "$(psql_value "select to_regclass('public.users') is null and to_regclass('public.rounds') is null")"
  push_migrations "$migrations"
  check "適用した版が、取得の記録の版と一致する" \
    "$(jq -r '.migration_versions | sort | join(",")' "$backup/manifest.json")" \
    "$(psql_value "select string_agg(version, ',' order by version) from supabase_migrations.schema_migrations")"
  check "取得のcommitだけにある未適用のmigrationは、適用されない" t "$(psql_value "select to_regclass('public.verify_unapplied') is null")"
  check "適用の後の利用者は、匿名化先だけである" 00000000-0000-4000-8000-000000000001 \
    "$(psql_value "select string_agg(id::text, ',') from auth.users")"
}

# 取得の記録だけをjqの式で変えた取得を作り、そのディレクトリを返す。
altered_backup() { # altered_backup <ディレクトリ名> <jqの式>
  local dir=$work/$1
  mkdir "$dir"
  cp "$work/backup/data.sql" "$dir/"
  jq "$2" "$work/backup/manifest.json" >"$dir/manifest.json"
  echo "$dir"
}

# 失敗するはずの復元を行い、失敗すること、理由、データが変わらないことを確かめる。標準エラーは$work/restore.errに残る。
# 復元の前の全ての表の指紋を rows_before_rejection に残す。
rows_before_rejection=""
check_rejected() { # check_rejected <名前> <理由の文言> <restore-db.shの引数>...
  local name=$1 reason=$2 before status=0 reason_found=false
  shift 2
  before=$(all_rows)
  rows_before_rejection=$before
  recovery/scripts/restore-db.sh "$@" >/dev/null 2>"$work/restore.err" || status=$?
  if grep -qF -- "$reason" "$work/restore.err"; then
    reason_found=true
  fi
  check "$name: 復元は失敗する" true "$([[ $status -ne 0 ]] && echo true || echo false)"
  check "$name: 理由が分かる" true "$reason_found"
  if [[ $reason_found == false ]]; then
    cat "$work/restore.err" >&2
  fi
  check "$name: 全ての表の行数と内容は変わらない" "$before" "$(all_rows)"
}

# 失敗や中断のときも、作業の平文を消し、DBを初期状態へ戻す。終了コードは元のまま返す。
cleanup() {
  local status=$?
  rm -rf "$work"
  reset_db || echo "DBを初期状態へ戻せませんでした(pnpm db:reset)" >&2
  exit "$status"
}
trap cleanup EXIT

# メールOTPでサインインする(利用者が居なければ登録される)。利用者IDを返す。
# Turnstileは、ローカルの公式テストキーが通す固定の値を使う。
sign_in() {
  local email=$1 code
  curl -fsS -X POST "$api_url/auth/v1/otp" -H "apikey: $anon_key" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$email\",\"create_user\":true,\"gotrue_meta_security\":{\"captcha_token\":\"XXXX.DUMMY.TOKEN.XXXX\"}}" >/dev/null
  local message_id=""
  for _ in $(seq 1 30); do
    message_id=$(curl -fsS "$mailpit_url/api/v1/search?query=$(jq -rn --arg q "to:$email" '$q|@uri')" | jq -r '.messages[0].ID // empty')
    [[ -n $message_id ]] && break
    sleep 0.5
  done
  [[ -n $message_id ]] || { echo "認証コードのメールが届きません: $email" >&2; return 1; }
  code=$(curl -fsS "$mailpit_url/api/v1/message/$message_id" | jq -r '.HTML' | grep -oE '(^|>)[[:space:]]*[0-9]{6}[[:space:]]*(<|$)' | grep -oE '[0-9]{6}' | head -1)
  curl -fsS -X DELETE "$mailpit_url/api/v1/messages" -d "{\"IDs\":[\"$message_id\"]}" -H 'Content-Type: application/json' >/dev/null
  curl -fsS -X POST "$api_url/auth/v1/verify" -H "apikey: $anon_key" -H 'Content-Type: application/json' \
    -d "{\"type\":\"email\",\"email\":\"$email\",\"token\":\"$code\"}" | jq -r '.user.id'
}

# 取得元にするDBを、今の全ての版のmigrationを適用した、利用者の居ない状態にする。
reset_source() { # reset_source <作業ディレクトリ名>
  local dir=$work/$1
  mkdir -p "$dir/supabase"
  cp -r supabase/config.toml supabase/templates supabase/migrations "$dir/supabase/"
  echo "-- 取得元を用意する"
  run_quietly pnpm --silent exec supabase db reset --workdir "$work/empty" --no-seed
  push_migrations "$dir"
}

# 複数のメールアドレスで同時にサインインし、利用者IDを、引数の順に1行ずつ返す。メールは宛先で探すため、同時でも取り違えない。
sign_in_all() { # sign_in_all <メールアドレス>...
  local email
  local -a pids=()
  for email in "$@"; do
    sign_in "$email" >"$work/sign-in-$email" &
    pids+=($!)
  done
  for pid in "${pids[@]}"; do
    wait "$pid" || return 1
  done
  for email in "$@"; do
    cat "$work/sign-in-$email"
  done
}

# 利用者IDを、DBでのUUIDの順に1行ずつ返す。
sorted_ids() { # sorted_ids <利用者ID>...
  local ids
  ids=$(IFS=,; echo "$*")
  psql_value "select id from unnest('{$ids}'::uuid[]) as u (id) order by id"
}

# 今のDBを取得し、取得の版のmigrationを準備する。取得は$work/<名前>、migrationは$work/<名前>-migrationsに置く。
take_backup() { # take_backup <名前> <記録するcommit>
  BACKUP_COMMIT=$2 recovery/scripts/dump-db.sh "$work/$1" >/dev/null
  (cd "$backup_repo" && python3 recovery/scripts/prepare-restore.py "$work/$1" "$work/$1-migrations") >/dev/null
}

# 削除の記録を適用した後に、どの版でも成り立つこと。
check_deleted() { # check_deleted <名前> <削除した利用者IDの配列のSQL>
  local orphan_rows
  orphan_rows=$(orphans)
  check "$1: 削除の記録の利用者は、auth.usersに居ない" 0 "$(psql_value "select count(*) from auth.users where id = any ($2)")"
  check "$1: 参照先の無い行が無い" "" "$orphan_rows"
}

team_id() { # team_id <1桁の番号>
  echo "00000000-0000-4000-8000-0000000000f$1"
}

# チームの数、所属(利用者IDと役割)、招待コード。
team_state() { # team_state <チームの番号>
  local id
  id=$(team_id "$1")
  psql_value "select concat_ws(' / ',
    (select count(*) from public.teams where id = '$id'),
    (select coalesce(string_agg(user_id || ':' || role, ',' order by user_id), '-') from public.team_members where team_id = '$id'),
    (select coalesce(max(code), '-') from public.team_invites where team_id = '$id'))"
}

# チームの場合の行を、取得元に作る。利用者は、UUIDの順にu1からu6で、削除の記録に入れるのはu1とu5である。
# u6は、削除の記録の利用者と同じチームにもラウンドにも居ない、無関係の利用者である。
create_team_rows() {
  # 管理者と所有者の検査はコミットの時点でも働くため、1トランザクションで作る。
  # 参加が早いか、時刻が同じでIDが小さいメンバーは、後に入れる。投入の順で管理者を選ぶ誤りを見分けるためである。
  psql "$database_url" -X -q --single-transaction -v ON_ERROR_STOP=1 \
    -v u1="$u1" -v u2="$u2" -v u3="$u3" -v u4="$u4" -v u5="$u5" -v u6="$u6" \
    -v t1="$(team_id 1)" -v t2="$(team_id 2)" -v t3="$(team_id 3)" -v t4="$(team_id 4)" \
    -v t5="$(team_id 5)" -v t6="$(team_id 6)" -v t7="$(team_id 7)" -v t8="$(team_id 8)" <<'SQL'
set search_path = public;
update users set name = v.name
from (values (:'u1'::uuid, 'u1'), (:'u2'::uuid, 'u2'), (:'u3'::uuid, 'u3'),
  (:'u4'::uuid, 'u4'), (:'u5'::uuid, 'u5'), (:'u6'::uuid, 'u6')) as v(id, name)
where users.id = v.id;
insert into teams (id, name) values
  (:'t1', 'earliest member'), (:'t2', 'same time'), (:'t3', 'owner only'), (:'t4', 'earliest deleted'),
  (:'t5', 'all deleted'), (:'t6', 'owner remains'), (:'t7', 'owners deleted'), (:'t8', 'unrelated');
insert into team_members (team_id, user_id, role, created_at) values
  (:'t1', :'u1', 'admin', '2026-09-01 10:00+09'),
  (:'t1', :'u2', 'member', '2026-09-03 10:00+09'),
  (:'t1', :'u3', 'member', '2026-09-02 10:00+09'),
  (:'t2', :'u1', 'admin', '2026-09-01 10:00+09'),
  (:'t2', :'u4', 'member', '2026-09-02 10:00+09'),
  (:'t2', :'u3', 'member', '2026-09-02 10:00+09'),
  (:'t3', :'u1', 'admin', '2026-09-01 10:00+09'),
  (:'t4', :'u1', 'admin', '2026-09-01 10:00+09'),
  (:'t4', :'u5', 'member', '2026-09-02 10:00+09'),
  (:'t4', :'u2', 'member', '2026-09-04 10:00+09'),
  (:'t4', :'u3', 'member', '2026-09-03 10:00+09'),
  (:'t5', :'u1', 'admin', '2026-09-01 10:00+09'),
  (:'t5', :'u5', 'member', '2026-09-02 10:00+09'),
  (:'t6', :'u1', 'admin', '2026-09-01 10:00+09'),
  (:'t6', :'u2', 'member', '2026-09-02 10:00+09'),
  (:'t6', :'u4', 'admin', '2026-09-03 10:00+09'),
  (:'t7', :'u1', 'admin', '2026-09-01 10:00+09'),
  (:'t7', :'u5', 'admin', '2026-09-02 10:00+09'),
  (:'t7', :'u2', 'member', '2026-09-04 10:00+09'),
  (:'t7', :'u4', 'member', '2026-09-03 10:00+09'),
  (:'t8', :'u6', 'admin', '2026-09-01 10:00+09'),
  (:'t8', :'u2', 'member', '2026-09-02 10:00+09');
insert into team_invites (team_id, code) values (:'t1', 'VERFYTEAM001'), (:'t3', 'VERFYTEAM003'), (:'t8', 'VERFYTEAM008');
insert into rounds (id, name, date, format, bow_type, status)
values ('00000000-0000-4000-8000-0000000000f9', 'unrelated round', '2026-09-10', 'outdoor', 'recurve', 'completed');
insert into round_owners (round_id, user_id, shooter_number) values ('00000000-0000-4000-8000-0000000000f9', :'u6', 1);
insert into round_owner_events (event_id, round_id, user_id, author_id, type, shooter_number)
values ('00000000-0000-4000-8000-000000000f93', '00000000-0000-4000-8000-0000000000f9', :'u6', :'u6', 'ADDED', 1);
insert into distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked)
select '00000000-0000-4000-8000-000000000f91', '00000000-0000-4000-8000-0000000000f9', 'a', 70, 12, 3,
  (select id from target_faces order by id limit 1), true;
insert into shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
values ('00000000-0000-4000-8000-0000000000f9', '00000000-0000-4000-8000-000000000f91', 1, 1, 1, '10', 10);
insert into shot_events (event_id, round_id, distance_id, type, author_id, end_number, shooter_number, score_str, score_int, shot_number, set_fields)
values ('00000000-0000-4000-8000-000000000f92', '00000000-0000-4000-8000-0000000000f9', '00000000-0000-4000-8000-000000000f91',
  'RECORDED', :'u6', 1, 1, '10', 10, 1, array['score', 'shooter_number']);
SQL
}

# 無関係の利用者u6の、利用者、チーム、ラウンドの記録。
team_unrelated() {
  local team round="round_id = '00000000-0000-4000-8000-0000000000f9'"
  team="team_id = '$(team_id 8)'"
  fingerprint auth.users "id = '$u6'" auth.identities "user_id = '$u6'" public.users "id = '$u6'" \
    public.teams "id = '$(team_id 8)'" public.team_members "$team" public.team_invites "$team" \
    public.rounds "id = '00000000-0000-4000-8000-0000000000f9'" public.round_owners "$round" public.round_owner_events "$round" \
    public.distances "$round" public.shots "$round" public.shot_events "$round"
}

# チームの場合の取得へ、削除の記録を適用した後の状態を確かめる。
check_teams() { # check_teams <取得の時点の無関係の記録の指紋>
  check "唯一の管理者を削除すると、参加が最も早い残るメンバーだけが管理者になり、招待コードは残る" \
    "1 / $u2:member,$u3:admin / VERFYTEAM001" "$(team_state 1)"
  check "参加の時刻が同じなら、利用者IDの小さい残るメンバーが管理者になる" "1 / $u3:admin,$u4:member / -" "$(team_state 2)"
  check "唯一の管理者を削除して残るメンバーがいないチームは、所属と招待コードごと無くなる" "0 / - / -" "$(team_state 3)"
  check "参加が最も早い人も削除の記録にあれば、記録に無いメンバーを管理者にする" "1 / $u2:member,$u3:admin / -" "$(team_state 4)"
  check "メンバーの全員が削除の記録にあるチームは無くなる" "0 / - / -" "$(team_state 5)"
  check "残る管理者がいれば、通常のメンバーは管理者にしない" "1 / $u2:member,$u4:admin / -" "$(team_state 6)"
  check "管理者の全員が削除の記録にあれば、参加が最も早い残るメンバーを管理者にする" "1 / $u2:member,$u4:admin / -" "$(team_state 7)"
  check "削除の記録の利用者が居ないチームは変わらない" "1 / $u2:member,$u6:admin / VERFYTEAM008" "$(team_state 8)"
  check "管理者のいないチームが無い" 0 "$(psql_value "select count(*) from public.teams t
    where not exists (select 1 from public.team_members tm where tm.team_id = t.id and tm.role = 'admin')")"
  check "無関係の利用者と記録は変わらない" "$1" "$(team_unrelated)"
}

# 普段の削除の処理だけでは、チームの唯一の管理者を削除できないことを、データを変えずに確かめる。
check_purge_refused() { # check_purge_refused <利用者ID>
  local status=0 before
  before=$(all_rows)
  psql "$database_url" -X -q -o /dev/null -v ON_ERROR_STOP=1 -c "begin; select public.purge_account('$1'); commit;" \
    2>"$work/purge.err" || status=$?
  check "purge_accountだけでは、チームの唯一の管理者の削除は拒否される" true \
    "$([[ $status -ne 0 ]] && grep -qF 'team_admin_required' "$work/purge.err" && echo true || echo false)"
  check "拒否された削除は、何も変えない" "$before" "$(all_rows)"
}

# purge_accountを差し替えるmigrationを書く。本文の注記の名前で、復元先の関数が差し替えた版かを見分ける。
write_purge_migration() { # write_purge_migration <版> <名前> <本文の文>
  cat >"$backup_repo/supabase/migrations/$1_$2.sql" <<SQL
create or replace function public.purge_account(target_user_id uuid) returns void
    language plpgsql security invoker
    set search_path to ''
    as \$\$
begin
  -- $2
  $3
end;
\$\$;
SQL
}

# ---- 準備(DBに依らないもの) ----
# 取得に記録するcommitは、取得元へまだ適用していないmigrationを含む(migrationの適用の直前の取得の形)。
# その後のcommitでmigrationを消し、準備がHEADや作業ツリーではなく、記録のcommitを読むことを確かめる。
backup_repo=$work/repo
temp_git() {
  git -C "$backup_repo" -c user.name=verify -c user.email=verify@example.test -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"
}
mkdir -p "$backup_repo/supabase" "$backup_repo/recovery/scripts"
cp -r supabase/migrations "$backup_repo/supabase/"
cp recovery/scripts/prepare-restore.py "$backup_repo/recovery/scripts/"
# 版は、以後に足すmigrationより新しいままにするため、遠い未来の値にする。
echo 'create table public.verify_unapplied (id integer);' >"$backup_repo/supabase/migrations/29980101000000_verify_unapplied.sql"
temp_git init -q
temp_git add .
temp_git commit -qm "add unapplied migration"
backup_commit=$(temp_git rev-parse HEAD)
temp_git rm -qr supabase/migrations
temp_git commit -qm "remove migrations"

# 削除の処理(purge_account)を差し替えた版。通常の版の後に、例外になる版、利用者を残す版の順で足す。
temp_git checkout -q "$backup_commit" -- supabase/migrations
write_purge_migration 29970101000001 verify_purge_raises "raise exception 'verify: purge_account failed';"
write_purge_migration 29970101000002 verify_purge_keeps "return;"
temp_git add supabase/migrations
temp_git commit -qm "replace purge_account"
purge_commit=$(temp_git rev-parse HEAD)
# 空の復元先を作るための作業ディレクトリ。起動中のローカルの設定だけを持ち、migrationとseedを持たない。
mkdir -p "$work/empty/supabase"
cp -r supabase/config.toml supabase/templates "$work/empty/supabase/"
# 取得に居ない利用者のID。
absent_id=11111111-1111-4111-8111-111111111111
anonymous=00000000-0000-4000-8000-000000000001

echo "== 取得元: 利用者11人(取得の後に削除する利用者、削除が取り消される利用者、チームの管理者を含む)と、記録を作る"
reset_source source
signed_in=$(sign_in_all keep@example.test gone@example.test gone2@example.test delegate@example.test cancelled@example.test \
  teams-1@example.test teams-2@example.test teams-3@example.test teams-4@example.test teams-5@example.test teams-6@example.test)
{ read -r keep_id; read -r gone_id; read -r gone2_id; read -r delegate_id; read -r cancelled_id; } <<<"$signed_in"
# shellcheck disable=SC2046
{ read -r u1; read -r u2; read -r u3; read -r u4; read -r u5; read -r u6; } <<<"$(sorted_ids $(tail -n 6 <<<"$signed_in"))"
# 所有者の検査はコミットの時点で働くため、1トランザクションで作る。
psql "$database_url" -X -q --single-transaction -v ON_ERROR_STOP=1 <<SQL
set search_path = public;
create temp table ids as select '$keep_id'::uuid as keep, '$gone_id'::uuid as gone, '$gone2_id'::uuid as gone2,
  '$delegate_id'::uuid as delegate, '$cancelled_id'::uuid as cancelled;
-- a1: keepだけのラウンド。b1: goneだけが所有者のラウンド。
-- b2: 番号1・2・3を持つ所有者keep・gone・gone2と、番号を持たない所有者delegateのラウンド。番号4の矢は持ち主が無い。
-- b5: 所有者keep(番号1)とcancelled(番号4)のラウンド。
insert into rounds (id, name, date, format, bow_type, status) values
  ('00000000-0000-4000-8000-0000000000a1', 'keep round', '2026-09-10', 'outdoor', 'recurve', 'in_progress'),
  ('00000000-0000-4000-8000-0000000000b1', 'gone solo', '2026-09-10', 'outdoor', 'recurve', 'completed'),
  ('00000000-0000-4000-8000-0000000000b2', 'gone shared', '2026-09-10', 'outdoor', 'recurve', 'completed'),
  ('00000000-0000-4000-8000-0000000000b5', 'cancelled shared', '2026-09-10', 'outdoor', 'recurve', 'completed');
insert into round_owners (round_id, user_id, shooter_number)
select '00000000-0000-4000-8000-0000000000a1'::uuid, keep, 1 from ids
union all select '00000000-0000-4000-8000-0000000000b1'::uuid, gone, 1 from ids
union all select '00000000-0000-4000-8000-0000000000b2'::uuid, keep, 1 from ids
union all select '00000000-0000-4000-8000-0000000000b2'::uuid, gone, 2 from ids
union all select '00000000-0000-4000-8000-0000000000b2'::uuid, gone2, 3 from ids
union all select '00000000-0000-4000-8000-0000000000b2'::uuid, delegate, null from ids
union all select '00000000-0000-4000-8000-0000000000b5'::uuid, keep, 1 from ids
union all select '00000000-0000-4000-8000-0000000000b5'::uuid, cancelled, 4 from ids;
-- チーム: 削除する利用者goneは所有者でないメンバー、gone2は所有者で、ほかに所有者keepがいる。
update users set name = 'keep name' from ids where users.id = ids.keep;
update users set name = 'gone name' from ids where users.id = ids.gone;
insert into teams (id, name) values ('00000000-0000-4000-8000-0000000000e1', 'backup team');
insert into team_members (team_id, user_id, role)
select '00000000-0000-4000-8000-0000000000e1'::uuid, keep, 'admin' from ids
union all select '00000000-0000-4000-8000-0000000000e1'::uuid, gone, 'member' from ids
union all select '00000000-0000-4000-8000-0000000000e1'::uuid, gone2, 'admin' from ids;
insert into team_invites (team_id, code) values ('00000000-0000-4000-8000-0000000000e1', 'VERFYREST0RE');
insert into distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked)
select d.id::uuid, d.round_id::uuid, 'a', 70, 12, 3, (select id from target_faces order by id limit 1), true
from (values
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-0000000000b3', '00000000-0000-4000-8000-0000000000b1'),
  ('00000000-0000-4000-8000-0000000000b4', '00000000-0000-4000-8000-0000000000b2'),
  ('00000000-0000-4000-8000-0000000000b6', '00000000-0000-4000-8000-0000000000b5')) as d(id, round_id);
insert into shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
select d.round_id, d.id, v.end_number, v.shot_number, v.shooter_number, v.score::text, v.score
from (values
  ('00000000-0000-4000-8000-0000000000a2', 1, 1, 1, 10),
  ('00000000-0000-4000-8000-0000000000b3', 1, 1, 1, 9),
  ('00000000-0000-4000-8000-0000000000b4', 1, 1, 2, 8),
  ('00000000-0000-4000-8000-0000000000b4', 1, 2, 1, 7),
  ('00000000-0000-4000-8000-0000000000b4', 1, 3, 3, 6),
  ('00000000-0000-4000-8000-0000000000b4', 2, 1, 4, 9),
  ('00000000-0000-4000-8000-0000000000b6', 1, 1, 4, 5)) as v(distance_id, end_number, shot_number, shooter_number, score)
join distances d on d.id = v.distance_id::uuid;
-- 操作者は、b2のマス1(射手2)がgone、マス2がgone2、マス3がdelegate、b6がcancelled。
insert into shot_events (event_id, round_id, distance_id, type, author_id, end_number, shooter_number, score_str, score_int, shot_number, set_fields)
select v.event_id::uuid, d.round_id, d.id, 'RECORDED', v.author, 1, v.shooter_number, v.score::text, v.score, v.shot_number, array['score', 'shooter_number']
from ids
cross join lateral (values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000b4', ids.gone, 1, 2, 8),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000b4', ids.gone2, 2, 3, 7),
  ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-0000000000b4', ids.delegate, 3, 3, 6),
  ('00000000-0000-4000-8000-0000000000c4', '00000000-0000-4000-8000-0000000000b6', ids.cancelled, 1, 4, 5)
) as v(event_id, distance_id, author, shot_number, shooter_number, score)
join distances d on d.id = v.distance_id::uuid;
-- 所有者の変更履歴: 消えるラウンドb1は操作者と利用者がgone、残るラウンドb2は利用者がgoneの行と操作者がgoneの行を持つ。
insert into round_owner_events (event_id, round_id, user_id, author_id, type, shooter_number)
select v.event_id::uuid, v.round_id::uuid, v.target, v.author, v.type, v.shooter_number
from ids
cross join lateral (values
  ('00000000-0000-4000-8000-0000000000c5', '00000000-0000-4000-8000-0000000000b1', ids.gone, ids.gone, 'ADDED', 1),
  ('00000000-0000-4000-8000-0000000000c6', '00000000-0000-4000-8000-0000000000b2', ids.gone, ids.keep, 'NUMBER_CHANGED', 2),
  ('00000000-0000-4000-8000-0000000000c7', '00000000-0000-4000-8000-0000000000b2', ids.keep, ids.gone, 'NUMBER_CHANGED', 1)
) as v(event_id, round_id, target, author, type, shooter_number);
insert into preset_rounds (id, owner_id, name, format, bow_type)
select '00000000-0000-4000-8000-0000000000d1'::uuid, gone, 'gone preset', 'outdoor', 'recurve' from ids;
SQL
create_team_rows
before_all=$(snapshot)
surviving="<> '00000000-0000-4000-8000-0000000000b1'"
numbers_before=$(shooter_numbers "$surviving")
users_before=$(psql_value "select count(*) from auth.users")
unrelated_taken=$(team_unrelated)
check_purge_refused "$u1"

echo "== 取得"
take_backup backup "$backup_commit"
manifest_tables=$(jq -r '.row_counts | length' "$work/backup/manifest.json")
check "取得の記録に表ごとの行数が入っている" true "$([[ $manifest_tables -ge 20 ]] && echo true || echo false)"
check "取得の記録のauth.usersの行数が、取得したDBの行数と一致する" "$users_before" "$(jq -r '.row_counts["\"auth\".\"users\""]' "$work/backup/manifest.json")"
check "取得物はpublicとauthの表だけを含む" 0 "$(jq '[.row_counts | keys[] | select(test("^\"(public|auth)\"\\.") | not)] | length' "$work/backup/manifest.json")"

echo "== 取得の後にgone、gone2、cancelledの順に削除した状態(期待)を作る"
# チームの唯一の管理者(u1)は、普段の削除の処理では削除できないため、チームの場合の利用者と記録(u1からu6、チーム、u6のラウンド)は
# 全記録の比較から除き、チームごとの期待(check_teams)で確かめる。
team_rows="$u1|$u2|$u3|$u4|$u5|$u6|00000000-0000-4000-8000-0000000000f[0-9]"
history_ids=$(psql_value "select string_agg(quote_literal(event_id), ',') from public.round_owner_events")
psql_value "select public.purge_account('$gone_id')" >/dev/null
psql_value "select public.purge_account('$gone2_id')" >/dev/null
psql_value "select public.purge_account('$cancelled_id')" >/dev/null
expected_after_delete=$(snapshot "$history_ids" "$team_rows")
check "削除の後も、残るラウンドの矢と履歴の射手の番号は変わらない" "$numbers_before" "$(shooter_numbers "$surviving")"
# 削除の記録は、実行と逆の順に並べ、取得に居ない利用者も含める。
deletions=("$gone2_id" "$gone_id" "$cancelled_id" "$u1" "$u5" "$absent_id")
printf '%s\n' "${deletions[@]}" >"$work/deletions.txt"
printf '%s\n' "${deletions[@]}" | tac >"$work/deletions-reversed.txt"

echo "== 取得元(削除の処理を差し替えた版): 削除の記録を適用できない取得を作る"
reset_source purge-source
{ read -r gone; read -r keep; } <<<"$(sorted_ids $(sign_in_all purge-1@example.test purge-2@example.test))"
# goneはチームの唯一の管理者である。適用の途中の管理者の交代も、確定しないことを確かめる。
psql "$database_url" -X -q --single-transaction -v ON_ERROR_STOP=1 -v gone="$gone" -v keep="$keep" -v team="$(team_id 1)" <<'SQL'
update public.users set name = 'gone' where id = :'gone';
update public.users set name = 'keep' where id = :'keep';
insert into public.teams (id, name) values (:'team', 'purge team');
insert into public.team_members (team_id, user_id, role) values (:'team', :'gone', 'admin'), (:'team', :'keep', 'member');
SQL
printf '%s\n' "$gone" >"$work/purge-deletions.txt"
cp "$backup_repo/supabase/migrations/29970101000001_verify_purge_raises.sql" "$work/purge-source/supabase/migrations/"
push_migrations "$work/purge-source"
take_backup purge-raises "$purge_commit"
cp "$backup_repo/supabase/migrations/29970101000002_verify_purge_keeps.sql" "$work/purge-source/supabase/migrations/"
push_migrations "$work/purge-source"
take_backup purge-keeps "$purge_commit"

# ---- 空の復元先(1つ目): 失敗して何も変えない場合を、続けて確かめる ----
# どの場合も、復元先を書き換えずに止まる。前の場合が書き込むと、以降の前提(空の復元先)が崩れるため、失敗が出たら残りを打ち切る。
# 削除の処理を差し替えた版のmigrationを足すと、通常の取得の版と一致しなくなるため、差し替えた版の2つは最後に、この順で行う。
rejections() {
  local failures_at_start=$failures empty_rows
  # reject <名前> <理由の文言> <restore-db.shの引数>...: 空のままの復元先で、失敗するはずの復元を確かめる。
  reject() {
    if ((failures > failures_at_start)); then
      echo "-- 打ち切り(前の場合が失敗したため、実行しない): $1" >&2
      return 0
    fi
    check_rejected "$@"
    check "$1: 復元の前の復元先は、用意した直後のままである" "$empty_rows" "$rows_before_rejection"
  }
  # purge_reject <名前> <取得の名前> <migrationの名前> <理由の文言>: 差し替えた削除の処理の版を足し、その取得の復元が何も確定しないことを確かめる。
  purge_reject() {
    if ((failures > failures_at_start)); then
      echo "-- 打ち切り(前の場合が失敗したため、実行しない): $1" >&2
      return 0
    fi
    push_migrations "$work/$2-migrations"
    check "$1: 適用した版が、取得の記録の版と一致する" \
      "$(jq -r '.migration_versions | sort | join(",")' "$work/$2/manifest.json")" \
      "$(psql_value "select string_agg(version, ',' order by version) from supabase_migrations.schema_migrations")"
    check "$1: 復元先のpurge_accountは、差し替えた版である" t \
      "$(psql_value "select prosrc like '%$3%' from pg_proc where oid = 'public.purge_account(uuid)'::regprocedure")"
    reject "$1" "$4" "$work/$2" "$work/purge-deletions.txt"
  }

  reset_empty
  empty_rows=$(all_rows)

  echo "== 利用者IDの形でない削除の記録と、他の接続が使っている復元先は、書き換えずに止める"
  printf '%s\n' "$gone_id" "not-a-uuid" >"$work/deletions-malformed.txt"
  reject "削除の記録に利用者IDの形でない行がある" "利用者IDの形ではありません" "$work/backup" "$work/deletions-malformed.txt"
  # 別の接続が表を読んだままのトランザクションを持つ。指紋の読み取りはこのロックと両立する。
  PGAPPNAME=verify-lock psql "$database_url" -X -q -c "begin; lock table public.users in access share mode; select pg_sleep(60);" >/dev/null 2>&1 &
  local lock_pid=$!
  for _ in $(seq 1 50); do
    [[ $(psql_value "select count(*) from pg_stat_activity where application_name = 'verify-lock' and wait_event = 'PgSleep'") == 1 ]] && break
    sleep 0.2
  done
  reject "復元先の表を他の接続が使っている" "他の接続が使っているため、ロックできません" "$work/backup" "$work/deletions.txt"
  psql_value "select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'verify-lock'" >/dev/null
  wait "$lock_pid" || true

  echo "== migrationの版の取り違えを止める"
  reject "復元先に足りない版がある" "migrationの版が取得と一致しません" \
    "$(altered_backup extra-version '.migration_versions += ["29990101000000"]')"
  reject "復元先に余分な版がある" "migrationの版が取得と一致しません" \
    "$(altered_backup missing-version '.migration_versions |= (sort | .[:-1])')"

  echo "== 行数の取り違えは、確定せずに止める"
  reject "取得の記録と行数が違う" "行数が一致しません" \
    "$(altered_backup count-mismatch '.row_counts["\"public\".\"users\""] += 1')"

  echo "== 削除の記録と無関係なチームに管理者がいなければ、確定しない"
  # 正常な操作では作れない状態のため、取得のデータの役割の1行だけを書き換える。行数と参照は変わらない。
  mkdir "$work/unowned"
  cp "$work/backup/manifest.json" "$work/unowned/"
  sed "s/^\($(team_id 8)\t$u6\t\)admin\t/\1member\t/" "$work/backup/data.sql" >"$work/unowned/data.sql"
  check "書き換えは、無関係のチームの管理者の役割の1行だけである" "1 $(team_id 8) $u6 member" \
    "$(diff "$work/backup/data.sql" "$work/unowned/data.sql" | awk -F'\t' '/^> / { count++; line = substr($1, 3) " " $2 " " $3 } END { print count, line }')"
  reject "無関係のチームに管理者がいない取得" "管理者のいないチームが 1 件あります" "$work/unowned" "$work/deletions.txt"

  echo "== 削除の記録の適用の途中で失敗すると、何も確定しない"
  purge_reject "削除の処理が例外になる" purge-raises verify_purge_raises "verify: purge_account failed"

  echo "== 適用の後に削除の記録の利用者が残ると、何も確定しない"
  purge_reject "削除の処理が利用者を残す" purge-keeps verify_purge_keeps "削除の記録にある利用者が 1 人残っています"
}
rejections

# ---- 空の復元先(2つ目): 削除の記録なしの復元と、データのある復元先への再実行 ----
echo "== 復元(削除の記録なし)は、取得の時点の状態に戻す"
reset_empty
recovery/scripts/restore-db.sh "$work/backup" >/dev/null
check "復元(削除の記録なし)の後の全記録が、チームを含めて取得の時点と一致する" "$before_all" "$(snapshot)"
# seqに一意の制約は無く、採番が戻っても何も失敗しないため、復元の後の追記が続きから振られることを確かめる。
check "復元の後に足した矢の変更履歴は、復元した履歴より後の順になる" later \
  "$(appended_order shot_events "round_id, distance_id, type, author_id, end_number, shot_number, shooter_number, score_str, score_int, set_fields")"
check "復元の後に足した所有者の変更履歴は、復元した履歴より後の順になる" later \
  "$(appended_order round_owner_events "round_id, user_id, author_id, type, shooter_number")"

echo "== データのある復元先は、書き換えずに止める"
# 取得に無い状態を作る。入れ直した後に失敗する誤りは、同じ内容に戻ると指紋で気付けないためである。
psql_value "update public.rounds set name = 'changed after restore' where id = '00000000-0000-4000-8000-0000000000a1'" >/dev/null
check_rejected "データのある復元先への再実行" "空でない表" "$work/backup" "$work/deletions.txt"
check "データのある復元先で止まったとき、理由の表示にメールアドレスが出ない" 0 "$(grep -c '@example\.test' "$work/restore.err" || true)"

echo "== 復元した利用者のサインイン"
check "取得時点の利用者が、メールOTPで同じ利用者IDのままサインインできる" "$keep_id" "$(sign_in keep@example.test)"

# ---- 空の復元先(3つ目): 削除の記録ありの復元 ----
echo "== 復元(削除の記録あり)は、削除の後と同じ状態にする。復元先のVaultへ先に登録した2件は、復元の後も残る"
reset_empty
# 新しいプロジェクトでは、復元の前にVaultの2件を登録する(migrationの適用の後、復元の前)。
psql "$database_url" -X -q -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
delete from vault.secrets where name in ('account_deletion_log_endpoint', 'account_deletion_log_key');
select vault.create_secret('https://verify-restore.example.test', 'account_deletion_log_endpoint'),
  vault.create_secret('verify-restore-vault-key', 'account_deletion_log_key');
SQL
vault_values() {
  psql_value "select string_agg(name || '=' || decrypted_secret, ' ' order by name) from vault.decrypted_secrets
    where name in ('account_deletion_log_endpoint', 'account_deletion_log_key')"
}
recovery/scripts/restore-db.sh "$work/backup" "$work/deletions.txt" >/dev/null
check "復元(削除の記録あり)の後の全記録(チームの場合の利用者と記録を除く)が、取得の後に削除した状態と一致する" \
  "$expected_after_delete" "$(snapshot "$history_ids" "$team_rows")"
check "復元の前に登録したVaultの2件の値が、復元の後も同じ" \
  "account_deletion_log_endpoint=https://verify-restore.example.test account_deletion_log_key=verify-restore-vault-key" "$(vault_values)"
check_deleted "復元(削除の記録あり)" "'{$gone_id,$gone2_id,$cancelled_id,$u1,$u5}'::uuid[]"

solo="'00000000-0000-4000-8000-0000000000b1'"
shared="'00000000-0000-4000-8000-0000000000b2'"
check "削除する利用者だけが所有者のラウンドは、子と所有者の変更履歴ごと無くなる" "0:0:0:0:0:0:0" \
  "$(psql_value "select concat_ws(':',
    (select count(*) from public.rounds where id = $solo), (select count(*) from public.distances where round_id = $solo),
    (select count(*) from public.shots where round_id = $solo), (select count(*) from public.shot_events where round_id = $solo),
    (select count(*) from public.round_events where round_id = $solo), (select count(*) from public.round_owners where round_id = $solo),
    (select count(*) from public.round_owner_events where round_id = $solo))")"
check "他の所有者が残るラウンドは、削除した利用者の所有者の行が番号ごと無くなる" "$delegate_id:-,$keep_id:1" \
  "$(psql_value "select string_agg(user_id || ':' || coalesce(shooter_number::text, '-'), ',' order by shooter_number nulls first) from public.round_owners where round_id = $shared")"
# 記録の利用者と操作者は、匿名化先の利用者になる。削除した所有者は2人である。
check "残るラウンドには、削除した所有者ごとにACCOUNT_DELETEDが1行増える(番号なし)" "2:2" \
  "$(psql_value "select concat_ws(':', count(*),
    count(*) filter (where user_id = '$anonymous' and author_id = '$anonymous' and shooter_number is null))
    from public.round_owner_events where round_id = $shared and type = 'ACCOUNT_DELETED'")"
# 削除の記録だけが残り、削除が取り消された利用者(cancelled)も、記録にあれば所有者でなくなる。
check "削除の記録にある利用者は所有者でなくなり、矢の番号は残る" "0:4" \
  "$(psql_value "select (select count(*) from public.round_owners where user_id = '$cancelled_id') || ':' || (select string_agg(shooter_number::text, ',') from public.shots where round_id = '00000000-0000-4000-8000-0000000000b5')")"
check "残るラウンドの矢と矢の履歴の射手の番号は、取得の時点と同じである" "$numbers_before" "$(shooter_numbers "$surviving")"
check_teams "$unrelated_taken"
restored_with_deletions=$(snapshot "$history_ids")

# ---- 空の復元先(4つ目): 削除の記録の順を逆にした復元 ----
echo "== 削除の記録の順を逆にする"
reset_empty
recovery/scripts/restore-db.sh "$work/backup" "$work/deletions-reversed.txt" >/dev/null
check "削除の記録を逆の順に並べても、復元の後の全記録は同じになる" "$restored_with_deletions" "$(snapshot "$history_ids")"

if ((failures > 0)); then
  echo "失敗: $failures 件" >&2
  exit 1
fi
echo "復元の機構の検証を終えました"
