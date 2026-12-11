#!/usr/bin/env bash
# 確認のスクリプト(recovery/scripts/check-recovery.sh、check-writeback.sql)を、ローカルのSupabaseで検証する。
# 各項目の合格、不合格、判定できないの場合と終了コード、データを変えないこと、公開キーをapikeyだけで送ること、
# 秘密の値と利用者・記録のIDを出さないこと、秘密の鍵を使わないこと、SQLが読み取り専用であること、TLSの検証を外さないこと、
# 時間切れで打ち切ること、書き戻しの確かめが成り立たないときに確定しないことを確かめる。
# HTTPの応答は、復旧の検証のスタブ(recovery/tests/http-stub.py)で作る。ローカルのSupabaseのData APIは、稼働している入口として使う。
# 本番・外部サービスは使わない。始めと終わりにローカルのDBを作り直す(supabase db reset)ため、他の作業と共有している環境では実行しない
# (CIのDB Testで確かめる)。CIでは、DBテストのジョブ(.github/workflows/ci.ymlのDB Test)で、verify-restore.shの前に実行する。
#
# 使い方: pnpm db:start の後に recovery/tests/verify-checks.sh(接続先は supabase status から読む)
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo_root"

status_env=$(pnpm --silent exec supabase status -o env 2>/dev/null) || { echo "ローカルのSupabaseが起動していません(pnpm db:start)" >&2; exit 1; }
status_value() { sed -n "s/^$1=\"\(.*\)\"$/\1/p" <<<"$status_env"; }
api_url=$(status_value API_URL)
database_url=$(status_value DB_URL)
anon_key=$(status_value ANON_KEY)

check_script=recovery/scripts/check-recovery.sh
work=$(mktemp -d)
failures=0
stub_pid=""
vault_key_value="verify-vault-key-$$-secret"
round_id=c0000000-0000-4000-8000-000000000001
owner_id=00000000-0000-0000-0000-00000000000a
other_id=c0000000-0000-4000-8000-000000000002
absent_id=c0000000-0000-4000-8000-0000000000ff
identity_id=c0000000-0000-4000-8000-0000000000fe
team_id=c0000000-0000-4000-8000-0000000000f1
fake_publishable_key=sb_publishable_verify_checks_fake_key
dummy_password="verify-dummy-password-$$"

check() { # check <名前> <期待> <実際>
  if [[ $2 == "$3" ]]; then
    echo "ok   $1"
  else
    echo "FAIL $1: 期待 [$2] 実際 [$3]" >&2
    failures=$((failures + 1))
  fi
}

check_contains() { # check_contains <名前> <含まれる文字列> <文章>
  if [[ $3 == *"$2"* ]]; then
    echo "ok   $1"
  else
    echo "FAIL $1: [$2] が出力にありません: $3" >&2
    failures=$((failures + 1))
  fi
}

psql_run() {
  psql "$database_url" -X -At -v ON_ERROR_STOP=1 "$@"
}

reset_database() {
  pnpm --silent exec supabase db reset >/dev/null 2>&1 || { echo "ローカルのDBを作り直せません(supabase db reset)" >&2; return 1; }
}

cleanup() {
  local status=$?
  set +e
  [[ -n $stub_pid ]] && kill "$stub_pid" 2>/dev/null
  reset_database
  rm -rf "$work"
  exit "$status"
}
reset_database
trap cleanup EXIT

# 認証とpublicの全ての表の、行数と内容の指紋(表ごとに1行)。1回のpsqlで得る。
all_rows() {
  psql_run <<'SQL'
select format('%I.%I', schemaname, tablename) || '=' || (xpath('/row/v/text()', query_to_xml(format(
  'select count(*) || '':'' || md5(coalesce(string_agg(to_jsonb(r)::text, '','' order by to_jsonb(r)::text), '''')) as v from %I.%I r',
  schemaname, tablename), false, true, '')))[1]::text
from pg_tables where schemaname in ('public', 'auth') order by 1;
SQL
}

# HTTPのスタブ。応答の種類を、そのまま経路の先頭(ホストの代わり)にする(例: http://127.0.0.1:<port>/stop/rest/v1/rounds)。
stub_port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')
mkdir "$work/scene"
jq -n '[$ARGS.positional[] | {key: ., value: .}] | from_entries' \
  --args stop stopcode stop404 slow echo keyrejected authmessage running runningextra ok \
  >"$work/scene/http.json"
: >"$work/http.log"
python3 recovery/tests/http-stub.py "$stub_port" "$work/scene" "$work/http.log" &
stub_pid=$!
for _ in $(seq 100); do
  if curl -s -o /dev/null "http://127.0.0.1:$stub_port/ok/"; then break; fi
  sleep 0.05
done
stub() { echo "http://127.0.0.1:$stub_port/$1"; }
unused_port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')
unreachable_db=postgresql://postgres:postgres@127.0.0.1:$unused_port/postgres

# run_check <名前> <期待する終了コード> <コマンド...>: 出力は $output。全ての出力を、後で秘密の値の検査に使う。
output=""
: >"$work/all-output.txt"
run_check() {
  local name=$1 expected=$2 status=0
  shift 2
  output=$("$@" 2>&1) || status=$?
  printf '%s\n' "$output" >>"$work/all-output.txt"
  check "$name: 終了コード" "$expected" "$status"
}

export SUPABASE_ANON_KEY=$anon_key
export TARGET_URL=$database_url

# 合格の行が1つも無いこと。
check_no_pass() { # check_no_pass <名前>
  check "$1: 合格の行が無い" 0 "$(grep -c $'^合格\t' <<<"$output" || true)"
}
# Data APIの項目(表とRPC)のうち、その判定の行の数。stopped は認証の入口も見るため、Data APIの判定は行で確かめる。
data_rows() { # data_rows <判定>
  grep -c "^$1"$'\tData API ' <<<"$output" || true
}

# ---- 停止の確かめ(Data APIの表とRPC) ----
SUPABASE_URL=$(stub stop) run_check "停止(表とRPCが503・PGRST002で、DBを読める。認証の入口は200)" 1 "$check_script" stopped
check "停止(表とRPCが503・PGRST002で、DBを読める): Data APIの2項目が合格" 2 "$(data_rows 合格)"
SUPABASE_URL=$(stub stop) TARGET_URL=$unreachable_db run_check "停止(停止の応答でも、DBへ接続できない)" 1 "$check_script" stopped
check_no_pass "停止(停止の応答でも、DBへ接続できない)"
check "停止(DBへ接続できない): 表とRPCの行が判定できないで、理由がDBの接続を示す" 2 \
  "$(grep -cE $'^判定できない\tData API (表\\(rounds\\)の読み取り|RPC\\(owned_round_ids\\))\t.*DBに接続できない' <<<"$output" || true)"
# 停止の応答は、HTTPの状態とcodeの両方で見分ける。
SUPABASE_URL=$(stub stopcode) run_check "停止(503で、codeが別)" 1 "$check_script" stopped
check_no_pass "停止(503で、codeが別)"
SUPABASE_URL=$(stub stop404) run_check "停止(codeがPGRST002で、HTTPの状態が404)" 1 "$check_script" stopped
check_no_pass "停止(codeがPGRST002で、HTTPの状態が404)"
SUPABASE_URL=$(stub ok) run_check "停止(稼働の2xx)" 1 "$check_script" stopped
check "停止(稼働の2xx): Data APIの2項目が不合格" 2 "$(data_rows 不合格)"
SUPABASE_URL=$api_url run_check "停止(ローカルのData API。有効)" 1 "$check_script" stopped
check_contains "停止(ローカルのData API): 42501は届いた証拠" "42501" "$output"
SUPABASE_URL=$(stub keyrejected) run_check "停止(公開キーの拒否)" 1 "$check_script" stopped
check_no_pass "停止(公開キーの拒否)"
check_contains "停止(公開キーの拒否): 画面の確かめを示す" "公開キーが拒否されています" "$output"
SUPABASE_URL=http://127.0.0.1:$unused_port run_check "停止(接続の失敗)" 1 "$check_script" stopped
check_contains "停止(接続の失敗): 全て判定できない" "合格 0、不合格 0、判定できない 3" "$output"
SUPABASE_URL=https://127.0.0.1:$stub_port/stop run_check "停止(TLSの失敗)" 1 "$check_script" stopped
check_contains "停止(TLSの失敗): 全て判定できない" "合格 0、不合格 0、判定できない 3" "$output"
# 表の読み取りの応答は16秒後で、15秒の待ち時間を超える。
SUPABASE_URL=$(stub slow) run_check "停止(表の読み取りが時間切れ)" 1 timeout 60 "$check_script" stopped
check_contains "停止(表の読み取りが時間切れ): 表の読み取りは判定できない" $'判定できない\tData API 表(rounds)の読み取り\t要求が届きませんでした' "$output"
SUPABASE_URL=$(stub echo) run_check "停止(本文に公開キーを埋め込むエラー)" 1 "$check_script" stopped

# ---- 認証の入口 ----
auth_row() { grep $'\t認証の入口' <<<"$output" | cut -f1; }
SUPABASE_URL=$(stub keyrejected) CHECK_AUTH_KEY_VERIFIED=1 run_check "認証の入口(公開キーの拒否で、同じキーの稼働の記録がある)" 1 "$check_script" stopped
check "認証の入口(公開キーの拒否で、稼働の記録がある): 認証の入口は合格" 合格 "$(auth_row)"
SUPABASE_URL=$(stub keyrejected) run_check "認証の入口(公開キーの拒否で、稼働の記録が無い)" 1 "$check_script" stopped
check "認証の入口(公開キーの拒否で、稼働の記録が無い): 認証の入口は判定できない" 判定できない "$(auth_row)"
SUPABASE_URL=$(stub authmessage) CHECK_AUTH_KEY_VERIFIED=1 run_check "認証の入口(公開キーの拒否と違うmessage)" 1 "$check_script" stopped
check "認証の入口(公開キーの拒否と違うmessage): 認証の入口は合格でない" 判定できない "$(auth_row)"
SUPABASE_URL=$(stub stop) CHECK_AUTH_KEY_VERIFIED=1 run_check "認証の入口(Data APIは停止、認証の入口は200)" 1 "$check_script" stopped
check "認証の入口(Data APIは停止、認証の入口は200): 認証の入口は不合格" 不合格 "$(auth_row)"

# ---- 再開の確かめ ----
SUPABASE_URL=$api_url run_check "再開(ローカルのSupabase。稼働)" 0 "$check_script" resumed
SUPABASE_URL=$(stub running) run_check "再開(スタブの稼働の形)" 0 "$check_script" resumed
SUPABASE_URL=$(stub stop) run_check "再開(表とRPCが停止の応答)" 1 "$check_script" resumed
SUPABASE_URL=$(stub keyrejected) run_check "再開(全ての入口が公開キーの拒否)" 1 "$check_script" resumed
check_contains "再開(全ての入口が公開キーの拒否): 公開キーの拒否を示す" "公開キー" "$output"
SUPABASE_URL=$(stub runningextra) run_check "再開(公開するスキーマにpublicの他がある)" 1 "$check_script" resumed
check "再開(公開するスキーマにpublicの他がある): 公開するスキーマの項目が不合格" 1 "$(grep -c $'^不合格\t公開するスキーマ' <<<"$output" || true)"
SUPABASE_URL=$(stub ok) run_check "再開(表の読み取りが2xx)" 1 "$check_script" resumed

# ---- 公開キーの送り方(apikeyだけで送り、Authorizationを付けない) ----
# 偽の公開キーでスタブへ送り、スタブが受けた全ての要求を確かめる。再開の前の確認は、DBの項目が対象外のため、接続できない先を指定する。
: >"$work/deletions-none.txt"
: >"$work/http.log"
for arguments in "stopped" "resumed" "pre-resume --new $work/deletions-none.txt --endpoint https://verify-checks.example.test"; do
  # shellcheck disable=SC2086
  SUPABASE_URL=$(stub ok) SUPABASE_ANON_KEY=$fake_publishable_key TARGET_URL=$unreachable_db "$check_script" $arguments >/dev/null 2>&1 || true
done
check "停止と認証の入口、再開、再開の前の公開キー: 全ての要求が、公開キーをapikeyで送り、Authorizationを付けない" \
  "[\"$(printf '%s' "$fake_publishable_key" | sha256sum | cut -d' ' -f1)\"]:false" \
  "$(jq -rs 'map("\(.apikey_sha | tojson):\(.authorization)") | unique | join(" ")' "$work/http.log")"

# ---- テストの行(ラウンド、利用者、Vault) ----
# 再開の前の確認が自分で選ぶ記録と利用者を1通りにする。論理削除されていない記録をテストの1件だけにし、
# 持ち主のチームに、テストの利用者1人(と、チームに入れない匿名化先)を除く全ての利用者を入れる。終わりにDBを作り直す。
deleted_user_id=00000000-0000-4000-8000-000000000001
psql_run -q >/dev/null <<SQL
insert into auth.users (id, instance_id, aud, role, email)
values ('$other_id', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'verify-checks-other@example.test');
begin;
select set_config('request.jwt.claim.sub', '$owner_id', true);
select public.create_round(gen_random_uuid(), '$round_id', 'Verify Checks', current_date, 'outdoor', 'recurve',
  '[{"distance_event_id":"c0000000-0000-4000-8000-000000000012","id":"c0000000-0000-4000-8000-000000000013","position_key":"a","distance":70,"is_marked":true,"total_ends":6,"arrows_per_end":6,"target_face_id":"a1000000-0000-0000-0000-000000000001"}]'::jsonb);
select public.record_shots(
  '[{"shot_event_id":"c0000000-0000-4000-8000-000000000014","distance_id":"c0000000-0000-4000-8000-000000000013","end_number":1,"shot_number":1,"score_str":"10","score_int":10,"shooter_number":1}]'::jsonb);
commit;
begin;
set local session_replication_role = replica;
update public.rounds set disabled_at = now() where disabled_at is null and id <> '$round_id';
insert into public.teams (id, name) values ('$team_id', 'Verify Checks Team');
insert into public.team_members (team_id, user_id, role) values ('$team_id', '$owner_id', 'admin');
insert into public.team_members (team_id, user_id, role)
select '$team_id', id, 'member' from public.users where id not in ('$owner_id', '$other_id', '$deleted_user_id');
commit;
SQL
endpoint=https://verify-checks.example.test
psql_run -q -c "select vault.update_secret(id, '$endpoint') from vault.secrets where name = 'account_deletion_log_endpoint'" \
  -c "select vault.create_secret('$vault_key_value', 'account_deletion_log_key')" >/dev/null

printf '%s\n' "$other_id" >"$work/deletions-other.txt"
printf '%s\n%s\n' "$absent_id" "" >"$work/deletions-absent.txt"

before=$(all_rows)

# ---- 再開の前の確認 ----
pre_resume=("$check_script" pre-resume)
permission_row() { grep $'\t権限' <<<"$output"; }
deletions_row() { grep $'\t削除の記録の利用者' <<<"$output"; }
SUPABASE_URL=$api_url run_check "再開の前(新しい本番環境。記録が1件で、持ち主のチームに居ない利用者が1人。全て合格)" 0 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
check "再開の前(新。持ち主のチームに居ない利用者が1人): 権限は合格" 合格 "$(permission_row | cut -f1)"
SUPABASE_URL=$api_url run_check "再開の前(既存の本番環境。Data APIが有効なら不合格)" 1 "${pre_resume[@]}" --old "$work/deletions-absent.txt" --endpoint "$endpoint"
SUPABASE_URL=$(stub stop) run_check "再開の前(既存の本番環境。止まったまま)" 0 "${pre_resume[@]}" --old "$work/deletions-absent.txt" --endpoint "$endpoint"
SUPABASE_URL=$(stub stop) run_check "再開の前(新しい本番環境。止まったままは不合格)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
SUPABASE_URL=$(stub ok) run_check "再開の前(新しい本番環境。匿名の読み取りが通ると不合格)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
# 削除の記録の利用者。
SUPABASE_URL=$api_url run_check "再開の前(削除の記録の利用者が残る)" 1 "${pre_resume[@]}" --new "$work/deletions-other.txt" --endpoint "$endpoint"
check_contains "再開の前(削除の記録の利用者が残る): usersは1、identitiesは0で不合格" $'不合格\t削除の記録の利用者\tauth.users 1件、auth.identities 0件' "$(deletions_row)"
psql_run -q >/dev/null <<SQL
begin;
set local session_replication_role = replica;
insert into auth.identities (provider_id, user_id, identity_data, provider, id)
values ('verify-checks-identity', '$absent_id', '{}', 'email', '$identity_id');
commit;
SQL
SUPABASE_URL=$api_url run_check "再開の前(削除の記録の利用者のidentitiesだけが残る)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
check_contains "再開の前(identitiesだけが残る): usersは0、identitiesは1で不合格" $'不合格\t削除の記録の利用者\tauth.users 0件、auth.identities 1件' "$(deletions_row)"
psql_run -q -c "delete from auth.identities where id = '$identity_id'" >/dev/null
SUPABASE_URL=$api_url run_check "再開の前(削除の記録が空)" 0 "${pre_resume[@]}" --new "$work/deletions-none.txt" --endpoint "$endpoint"
SUPABASE_URL=$api_url TARGET_URL=$unreachable_db run_check "再開の前(DBへ接続できない)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
check_contains "再開の前(DBへ接続できない): 削除の記録の利用者は判定できない" "判定できない" "$(deletions_row)"
SUPABASE_URL=$api_url TARGET_URL=postgresql://postgres:$dummy_password@127.0.0.1:$unused_port/postgres \
  run_check "再開の前(接続文字列にパスワードがあり、DBへ接続できない)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
# 送り先と鍵。
SUPABASE_URL=$api_url run_check "再開の前(送り先が違う)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint https://other.verify-checks.example.test
check_contains "再開の前(送り先が違う): 不合格" "不合格	削除の記録の送り先" "$output"
# 権限。
psql_run -q -c "grant select on public.rounds to anon" >/dev/null
SUPABASE_URL=$api_url run_check "再開の前(権限: anonが読み取りを拒否されない)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
check_contains "再開の前(anon): 不合格の理由" "anon allowed" "$output"
psql_run -q -c "revoke select on public.rounds from anon" >/dev/null
# 自分で選んだ記録と利用者で、両方の向きの判定が空でないこと。
psql_run -q -c "alter table public.rounds disable row level security" >/dev/null
SUPABASE_URL=$api_url run_check "再開の前(権限: 行レベルの保護が外れ、読めないはずの利用者が読める)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
check "再開の前(行レベルの保護が外れている): 権限は不合格" 不合格 "$(permission_row | cut -f1)"
psql_run -q -c "alter table public.rounds enable row level security" >/dev/null
psql_run -q -c "revoke select on public.rounds from authenticated" >/dev/null
SUPABASE_URL=$api_url run_check "再開の前(権限: authenticatedのselectが外れ、持ち主が読めない)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
check "再開の前(authenticatedのselectが外れている): 権限は不合格" 不合格 "$(permission_row | cut -f1)"
psql_run -q -c "grant select on public.rounds to authenticated" >/dev/null
# DBへは接続できるが、利用者の表を読めない役割で、SQLが失敗する。
limited_url=${database_url/postgres:postgres@/authenticator:postgres@}
TARGET_URL=$limited_url SUPABASE_URL=$api_url run_check "再開の前(SQLの失敗)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
check_contains "再開の前(SQLの失敗): DBの項目は判定できない" "判定できない	権限" "$output"
psql_run -q -c "select vault.update_secret(id, 'disabled') from vault.secrets where name = 'account_deletion_log_endpoint'" >/dev/null
SUPABASE_URL=$api_url run_check "再開の前(送り先がdisabled)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
psql_run -q -c "select vault.update_secret(id, '$endpoint') from vault.secrets where name = 'account_deletion_log_endpoint'" \
  -c "select vault.update_secret(id, '') from vault.secrets where name = 'account_deletion_log_key'" >/dev/null
SUPABASE_URL=$api_url run_check "再開の前(鍵が空)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
psql_run -q -c "select vault.update_secret(id, '$vault_key_value') from vault.secrets where name = 'account_deletion_log_key'" >/dev/null

# ---- データを変えないこと ----
check "データを変えない(全ての表の指紋)" "$before" "$(all_rows)"

# ---- 秘密の値を出さないこと、秘密の鍵を使わないこと ----
secret_leaks=""
for secret in "$anon_key" "$fake_publishable_key" "$database_url" "$vault_key_value" "$dummy_password" "$owner_id" "$other_id" "$round_id"; do
  if grep -qF -- "$secret" "$work/all-output.txt"; then secret_leaks+=" [${secret:0:12}...]"; fi
done
check "出力に秘密の値と、利用者と記録のIDが無い" "" "$secret_leaks"
check "service_roleの鍵を使わない(注釈の外に名前が無い)" 0 \
  "$(cat recovery/scripts/check-recovery.sh recovery/scripts/check-*.sql | grep -vE '^\s*(#|--)' | grep -cE 'SERVICE_ROLE|service_role|sb_secret' || true)"

# ---- 確認のスクリプトは、読み取り専用で、書き込まず、TLSの検証を外さない ----
# 取り消される書き込みと、TLSの検証を外すことは、挙動(全ての表の指紋、TLSの失敗)に現れないため、ソースで確かめる。
for sql_file in recovery/scripts/check-deletions.sql recovery/scripts/check-pre-resume.sql; do
  check "$sql_file: 最初の文が、読み取り専用のトランザクションの開始である" 'begin transaction read only;' \
    "$(grep -v '^\s*--' "$sql_file" | grep -v '^\s*$' | grep -v '^\\' | head -n 1)"
  check "$sql_file: ROLLBACKで終わる" rollback "$(grep -v '^\s*--' "$sql_file" | grep -v '^\s*$' | tail -n 1 | tr -d ';' | tr 'A-Z' 'a-z')"
done
check "check-recovery.shは、TLSの検証を外さない(curlに-k、--insecureが無い)" 0 "$(grep -cE '(^|[ "(])-[A-Za-z]*k[A-Za-z]*([ "]|$)|--insecure' recovery/scripts/check-recovery.sh || true)"

# ---- 再開の前の確認: 読めない利用者が居ない場合と、記録が無い場合 ----
psql_run -q -c "insert into public.team_members (team_id, user_id, role) values ('$team_id', '$other_id', 'member')" >/dev/null
SUPABASE_URL=$api_url run_check "再開の前(新。全ての利用者が持ち主のチームに居る)" 0 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
check_contains "再開の前(全ての利用者が持ち主のチームに居る): 権限は合格で、読めない利用者は該当なし" $'合格\t権限' "$(permission_row | grep '該当なし')"
psql_run -q >/dev/null <<SQL
begin;
set local session_replication_role = replica;
delete from public.team_members where team_id = '$team_id' and user_id = '$other_id';
update public.rounds set disabled_at = now() where id = '$round_id';
commit;
SQL
SUPABASE_URL=$api_url run_check "再開の前(新。論理削除されていない記録が無い)" 0 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --endpoint "$endpoint"
check_contains "再開の前(論理削除されていない記録が無い): 権限は合格で該当なし" $'合格\t権限' "$(permission_row | grep '該当なし')"
psql_run -q >/dev/null <<SQL
begin;
set local session_replication_role = replica;
update public.rounds set disabled_at = null where id = '$round_id';
delete from public.team_members where team_id = '$team_id' and user_id <> '$owner_id';
commit;
SQL

# ---- 書き戻しの確かめ(check-writeback.sql) ----
writeback() { # writeback <トランザクションの中身> => 終了コードと出力
  psql "$database_url" -X -At -v ON_ERROR_STOP=1 >"$work/writeback.out" 2>&1 <<SQL
begin;
$1
\ir $repo_root/recovery/scripts/check-writeback.sql
commit;
SQL
}
failed_status() { if (($1 != 0)); then echo 失敗; else echo 成功; fi; }

distance_id=c0000000-0000-4000-8000-000000000013
shot_cell() { echo "distance_id = '$distance_id' and end_number = 1 and shot_number = $1"; } # shot_cell <マスの番号>
add_shot() { # add_shot <マスの番号> => 矢を足す文。updated_atは書かない。
  echo "insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
values ('$round_id', '$distance_id', 1, $1, 1, '8', 8);"
}
add_shot_event() { # add_shot_event <マスの番号> => 矢の変更履歴を足す文
  echo "insert into public.shot_events (event_id, round_id, distance_id, type, author_id, end_number, shot_number, shooter_number, score_str, score_int, set_fields)
values (gen_random_uuid(), '$round_id', '$distance_id', 'RECORDED', '$owner_id', 1, $1, 1, '8', 8, array['score', 'shooter_number']);"
}

status=0
writeback "update public.rounds set name = 'Verify Checks' where id = '$round_id';
update public.distances set distance = 60 where id = '$distance_id';
update public.shots set score_str = '8', score_int = 8 where $(shot_cell 1);
$(add_shot 2)
insert into public.round_events (event_id, round_id, type, author_id, name, set_fields)
values (gen_random_uuid(), '$round_id', 'UPDATED', '$owner_id', 'Verify Checks', array['name']);
insert into public.distance_events (event_id, round_id, distance_id, type, author_id, distance, set_fields)
values (gen_random_uuid(), '$round_id', '$distance_id', 'UPDATED', '$owner_id', 60, array['distance']);
$(add_shot_event 1)
$(add_shot_event 2)" || status=$?
check "書き戻しの確かめ(合格): 確定する" 0 "$status"
check_contains "書き戻しの確かめ(合格): 判定" "合格: 変えた行の変更履歴" "$(cat "$work/writeback.out")"

no_history() { # no_history <名前> <トランザクションの中身>
  local rows_before status=0
  rows_before=$(all_rows)
  writeback "$2" || status=$?
  check "書き戻しの確かめ($1): 失敗する" 失敗 "$(failed_status "$status")"
  check_contains "書き戻しの確かめ($1): 1件の不合格" "不合格: 変えた行の変更履歴: 変更履歴のない行が 1 件あります" "$(cat "$work/writeback.out")"
  check "書き戻しの確かめ($1): 全ての表が変わらない" "$rows_before" "$(all_rows)"
}
no_history ラウンドの変更だけ "update public.rounds set name = 'Changed' where id = '$round_id';"
no_history 距離の変更だけ "update public.distances set distance = 50 where id = '$distance_id';"
no_history 別の対象の履歴だけ "update public.shots set score_str = '7', score_int = 7 where $(shot_cell 1);
update public.shots set score_str = '7', score_int = 7 where $(shot_cell 2);
$(add_shot_event 2)"
no_history 履歴の無い追加 "$(add_shot 3)"

# 所有者のいないラウンドと管理者のいないチームは、それぞれ単独で不合格になる。異常な状態はトリガーを抑えて作り、確かめの前に戻す。
anomaly() { # anomaly <名前> <異常を作る文>
  local rows_before status=0
  rows_before=$(all_rows)
  writeback "set local session_replication_role = replica;
$2
set local session_replication_role = origin;" || status=$?
  check "書き戻しの確かめ($1): 失敗する" 失敗 "$(failed_status "$status")"
  check_contains "書き戻しの確かめ($1): 不合格" "不合格: 所有者のいないラウンドと管理者のいないチーム: 1 件あります" "$(cat "$work/writeback.out")"
  check "書き戻しの確かめ($1): 全ての表が変わらない" "$rows_before" "$(all_rows)"
}
anomaly 所有者のいないラウンド "delete from public.round_owners where round_id = '$round_id';"
anomaly 管理者のいないチーム "update public.team_members set role = 'member' where team_id = '$team_id';"

if ((failures > 0)); then
  echo "確認のスクリプトの検証が $failures 件失敗しました" >&2
  exit 1
fi
echo "確認のスクリプトの検証を終えました"
