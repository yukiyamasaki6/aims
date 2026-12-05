#!/usr/bin/env bash
# 確認のスクリプト(recovery/scripts/check-recovery.sh、check-writeback.sql)を、ローカルのSupabaseで検証する。
# 各項目の合格、不合格、判定できないの場合と終了コード、データを変えないこと、秘密の値を出さないこと、
# 書き戻しの確かめが成り立たないときに確定しないことを確かめる。
# HTTPの応答は、停止の応答や5xxなどを返す小さなスタブ(python3)で作る。ローカルのSupabaseのData APIは、稼働している入口として使う。
# 本番・外部サービスは使わない。テストが作る行(ラウンド、利用者、Vaultの値)は、成否にかかわらず最後に元へ戻す。
# CIでは、DBテストのジョブ(.github/workflows/ci.ymlのDB Test)で、verify-restore.shの後に実行する。
#
# 使い方: pnpm db:start の後に recovery/tests/verify-checks.sh
# 環境変数: VERIFY_API_URL(既定 http://127.0.0.1:54321)、DATABASE_URL(既定 ローカルのDB)、VERIFY_ANON_KEY(既定 supabase statusの値)
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo_root"

api_url=${VERIFY_API_URL:-http://127.0.0.1:54321}
database_url=${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}
anon_key=${VERIFY_ANON_KEY:-$(pnpm --silent exec supabase status -o env | sed -n 's/^ANON_KEY="\(.*\)"$/\1/p')}
[[ -n $anon_key ]] || { echo "ローカルのSupabaseが起動していません(pnpm db:start)" >&2; exit 1; }

check_script=recovery/scripts/check-recovery.sh
work=$(mktemp -d)
failures=0
stub_pid=""
sink_pid=""
vault_key_value="verify-vault-key-$$-secret"
round_id=c0000000-0000-4000-8000-000000000001
owner_id=00000000-0000-0000-0000-00000000000a
other_id=c0000000-0000-4000-8000-000000000002
absent_id=c0000000-0000-4000-8000-0000000000ff
identity_id=c0000000-0000-4000-8000-0000000000fe
team_id=c0000000-0000-4000-8000-0000000000f1
orphan_round_id=c0000000-0000-4000-8000-0000000000f2
dummy_password="verify-dummy-password-$$"
fake_publishable_key=sb_publishable_verify_checks_fake_key
original_endpoint=""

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

cleanup() {
  local status=$?
  set +e
  [[ -n $stub_pid ]] && kill "$stub_pid" 2>/dev/null
  [[ -n $sink_pid ]] && kill "$sink_pid" 2>/dev/null
  psql "$database_url" -X -q -v ON_ERROR_STOP=0 >/dev/null 2>&1 <<SQL
begin;
set local session_replication_role = replica;
delete from public.shot_events where round_id = '$round_id';
delete from public.shots where round_id = '$round_id';
delete from public.distance_events where round_id = '$round_id';
delete from public.distances where round_id = '$round_id';
delete from public.round_owner_events where round_id = '$round_id';
delete from public.round_events where round_id = '$round_id';
delete from public.round_owners where round_id = '$round_id';
delete from public.rounds where id = '$round_id';
delete from public.team_members where team_id = '$team_id';
delete from public.teams where id = '$team_id';
delete from public.rounds where id = '$orphan_round_id';
delete from public.users where id = '$other_id';
delete from auth.users where id = '$other_id';
delete from auth.identities where id = '$identity_id';
delete from vault.secrets where name = 'account_deletion_log_key';
commit;
revoke select on public.rounds from anon;
SQL
  if [[ -n $original_endpoint ]]; then
    psql "$database_url" -X -q -c "select vault.update_secret(id, '$original_endpoint', 'account_deletion_log_endpoint') from vault.secrets where name in ('account_deletion_log_endpoint', 'verify_checks_moved_endpoint')" >/dev/null 2>&1
  fi
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

# 認証とpublicの全ての表の、行数と内容の指紋。
all_rows() {
  local table
  for table in $(psql_run -c "select format('%I.%I', schemaname, tablename) from pg_tables where schemaname in ('public', 'auth') order by 1"); do
    echo "$table=$(psql_run -c "select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(r)::text, ',' order by to_jsonb(r)::text), '')) from $table r")"
  done
}

# スタブのHTTPのサーバー。経路の先頭が応答の種類になる(例: /stop/rest/v1/rounds)。
cat >"$work/stub.py" <<'PY'
import json, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

counter_path = sys.argv[2]
expected_apikey = sys.argv[3]
requests_path = counter_path + "-requests"


class Server(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        pass

    def get_request(self):
        connection = super().get_request()
        with open(counter_path, "a") as counter:
            counter.write("x")
        return connection


class Handler(BaseHTTPRequestHandler):
    def record(self):
        # 送られたヘッダーの値と本文は書かない。
        path = "/" + self.path.split("?")[0].lstrip("/").partition("/")[2]
        apikey = "一致" if self.headers.get_all("apikey") == [expected_apikey] else "不一致"
        authorization = "あり" if "Authorization" in self.headers else "なし"
        with open(requests_path, "a") as requests:
            requests.write(f"{self.command} {path} apikey={apikey} Authorization={authorization}\n")

    def respond(self):
        # 呼び出し元が応答の直後に記録を読むため、応答(と待ち)の前に記録する。
        self.record()
        kind = self.path.lstrip("/").split("/")[0]
        status, body, content_type = 200, "[]", "application/json"
        if kind == "pgrst":
            status, body = 400, json.dumps({"code": "PGRST100", "message": "x"})
        elif kind == "denied":
            status, body = 401, json.dumps({"code": "42501", "message": "permission denied"})
        elif kind == "stop":
            status, body = 404, json.dumps({"code": "STOPPED", "message": "x"})
        elif kind == "stop401":
            status, body = 401, json.dumps({"code": "STOPPED", "message": "x"})
        elif kind == "rpcrunning":
            # 表は停止の応答、RPCは稼働している応答にする(片方だけが止まっている状態)。
            if "/rpc/" in self.path:
                status, body = 200, "[]"
            else:
                status, body = 404, json.dumps({"code": "STOPPED", "message": "x"})
        elif kind == "tablerunning":
            if "/rpc/" in self.path:
                status, body = 404, json.dumps({"code": "STOPPED", "message": "x"})
            else:
                status, body = 200, "[]"
        elif kind == "other404":
            status, body = 404, json.dumps({"code": "other_x", "message": "x"})
        elif kind == "html404":
            status, body, content_type = 404, "<html>not found</html>", "text/html"
        elif kind == "echo":
            # 受け取った鍵を本文へ埋め込むエラー。出力へ本文を写さないことを確かめる。
            status, body = 400, json.dumps({"code": "PGRST100", "message": self.headers.get("apikey")})
        elif kind == "e500":
            status, body, content_type = 500, "<html>error</html>", "text/html"
        elif kind == "slow":
            time.sleep(4)
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_POST = respond

    def log_message(self, *args):
        pass


Server(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
PY
stub_port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')
python3 "$work/stub.py" "$stub_port" "$work/stub-connections" "$fake_publishable_key" &
stub_pid=$!
sink_port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')
python3 "$work/stub.py" "$sink_port" "$work/sink-connections" "$fake_publishable_key" &
sink_pid=$!
sleep 1
stub() { echo "http://127.0.0.1:$stub_port/$1"; }
unused_port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')

: >"$work/all-output.txt"
# run_check <名前> <期待する終了コード> <コマンド...>: 出力は $output、後で秘密の値の検査に使う。
output=""
run_check() {
  local name=$1 expected=$2 status=0
  shift 2
  output=$("$@" 2>&1) || status=$?
  printf '%s\n' "$output" >>"$work/all-output.txt"
  check "$name: 終了コード" "$expected" "$status"
}

export SUPABASE_ANON_KEY=$anon_key
export TARGET_URL=$database_url
export CHECK_TIMEOUT=2

# ---- 停止の確かめ(Data APIの表とRPC)。停止の応答の形が空の間 ----
SUPABASE_URL=$(stub ok) run_check "停止(稼働の2xx)" 1 "$check_script" stopped
check_contains "停止(稼働の2xx): 不合格" "不合格" "$output"
SUPABASE_URL=$(stub pgrst) run_check "停止(PostgRESTのエラー)" 1 "$check_script" stopped
check_contains "停止(PostgRESTのエラー): 不合格" "不合格" "$output"
SUPABASE_URL=$(stub denied) run_check "停止(42501)" 1 "$check_script" stopped
check_contains "停止(42501): 合格にならない" "合格 0、不合格 2" "$output"
SUPABASE_URL=$api_url run_check "停止(ローカルのData API。有効)" 1 "$check_script" stopped
check_contains "停止(ローカルのData API): 42501は届いた証拠" "42501" "$output"
SUPABASE_URL=$(stub stop) run_check "停止(形が空の間の停止の候補)" 2 "$check_script" stopped
check_contains "停止(形が空の間の停止の候補): 判定できない" "判定できない 2" "$output"
SUPABASE_URL=$(stub html404) run_check "停止(コードの無い404)" 2 "$check_script" stopped
SUPABASE_URL=$(stub e500) run_check "停止(5xx)" 2 "$check_script" stopped
SUPABASE_URL=http://127.0.0.1:$unused_port run_check "停止(接続の失敗)" 2 "$check_script" stopped
SUPABASE_URL=$(stub slow) run_check "停止(時間切れ)" 2 "$check_script" stopped
SUPABASE_URL=https://127.0.0.1:$stub_port run_check "停止(TLSの失敗)" 2 "$check_script" stopped
SUPABASE_URL=$(stub echo) run_check "停止(本文に鍵を埋め込むエラー)" 1 "$check_script" stopped
# ---- 認証の入口 ----
SUPABASE_URL=$(stub ok) run_check "認証の入口(2xx)" 1 "$check_script" stopped --auth
SUPABASE_URL=$(stub other404) run_check "認証の入口(拒否の候補。形が空の間)" 2 "$check_script" stopped --auth
check_contains "認証の入口: 項目が出る" "認証の入口" "$output"
for kind in e500 html404 slow; do
  SUPABASE_URL=$(stub "$kind") CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "停止と認証の入口($kind)" 2 "$check_script" stopped --auth
  check_contains "停止と認証の入口($kind): 全て判定できない" "合格 0、不合格 0、判定できない 3" "$output"
done
SUPABASE_URL=http://127.0.0.1:$unused_port run_check "停止と認証の入口(接続の失敗)" 2 "$check_script" stopped --auth
check_contains "停止と認証の入口(接続の失敗): 全て判定できない" "合格 0、不合格 0、判定できない 3" "$output"
SUPABASE_URL=$(stub denied) CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "認証の入口(42501は稼働の証拠にしない)" 1 "$check_script" stopped --auth
check_contains "認証の入口(42501): 認証の入口は判定できない" "判定できない	認証の入口" "$output"
# ---- 停止の応答の形を入れた後は、その形だけが合格になる ----
SUPABASE_URL=$(stub stop) CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "停止(形が一致)" 0 "$check_script" stopped
check_contains "停止(形が一致): 合格" "結果: 合格 2、不合格 0、判定できない 0" "$output"
SUPABASE_URL=$(stub stop) CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "停止と認証の入口(形が一致)" 0 "$check_script" stopped --auth
check_contains "停止と認証の入口(形が一致): 3項目が合格" "結果: 合格 3、不合格 0、判定できない 0" "$output"
SUPABASE_URL=$(stub other404) CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "停止(別の404)" 2 "$check_script" stopped
SUPABASE_URL=$(stub ok) CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "停止(形を入れても2xxは不合格)" 1 "$check_script" stopped
SUPABASE_URL=$(stub stop401) CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "停止(識別子が同じでもHTTPの状態が違う)" 2 "$check_script" stopped
SUPABASE_URL=$(stub rpcrunning) CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "停止(表だけ停止、RPCは稼働)" 1 "$check_script" stopped
check_contains "停止(表だけ停止、RPCは稼働): 表は合格、RPCは不合格" "合格 1、不合格 1、判定できない 0" "$output"
SUPABASE_URL=$(stub tablerunning) CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "停止(RPCだけ停止、表は稼働)" 1 "$check_script" stopped
check_contains "停止(RPCだけ停止、表は稼働): 表は不合格、RPCは合格" "合格 1、不合格 1、判定できない 0" "$output"
SUPABASE_URL=$(stub denied) CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "停止(形を入れても42501は不合格)" 1 "$check_script" stopped
SUPABASE_URL=$(stub ok) CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "認証の入口(形を入れても2xxは不合格)" 1 "$check_script" stopped --auth
run_check "引数の誤り(サブコマンド)" 2 "$check_script" unknown
SUPABASE_URL=$(stub ok) run_check "引数の誤り(不明な引数)" 2 "$check_script" stopped --other

# ---- 公開キーの送り方(apikeyだけで送り、Authorizationを付けない) ----
# check_sent <名前> <期待する要求の行> <コマンド...>: 偽の公開キーでスタブへ送り、スタブが受けた要求の全てを確かめる。
check_sent() {
  local name=$1 expected=$2
  shift 2
  : >"$work/stub-connections-requests"
  output=$(SUPABASE_URL=$(stub ok) SUPABASE_ANON_KEY=$fake_publishable_key "$@" 2>&1) || true
  printf '%s\n' "$output" >>"$work/all-output.txt"
  check "$name: 送った要求" "$expected" "$(cat "$work/stub-connections-requests")"
}
sent_as_apikey="apikey=一致 Authorization=なし"
check_sent "停止と認証の入口の公開キー" "GET /rest/v1/rounds $sent_as_apikey
POST /rest/v1/rpc/readable_round_ids $sent_as_apikey
GET /auth/v1/settings $sent_as_apikey" "$check_script" stopped --auth
: >"$work/deletions-none.txt"
# DBの項目は対象外のため、接続できない先を指定する。
TARGET_URL=postgresql://postgres:postgres@127.0.0.1:$unused_port/postgres check_sent "再開の前の表の要求の公開キー" \
  "GET /rest/v1/rounds $sent_as_apikey" \
  "$check_script" pre-resume --new "$work/deletions-none.txt" --round "$round_id" --owner "$owner_id" --other "$other_id"

# ---- テストの行(ラウンド、利用者、Vault) ----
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
insert into public.teams (id, name) values ('$team_id', 'Verify Checks Team');
insert into public.team_members (team_id, user_id, role) values ('$team_id', '$owner_id', 'admin');
commit;
SQL
original_endpoint=$(psql_run -c "select decrypted_secret from vault.decrypted_secrets where name = 'account_deletion_log_endpoint'")
endpoint=https://127.0.0.1:$sink_port
psql_run -q -c "select vault.update_secret(id, '$endpoint') from vault.secrets where name = 'account_deletion_log_endpoint'" \
  -c "select vault.create_secret('$vault_key_value', 'account_deletion_log_key')" >/dev/null

printf '%s\n' "$owner_id" >"$work/deletions-present.txt"
printf '%s\n' "$other_id" >"$work/deletions-other.txt"
printf '%s\n%s\n' "$absent_id" "" >"$work/deletions-absent.txt"
printf '%s\n' "not-a-uuid" >"$work/deletions-malformed.txt"
: >"$work/deletions-empty.txt"

before=$(all_rows)

# ---- 削除の記録の利用者 ----
run_check "削除(利用者が残る)" 1 "$check_script" deletions "$work/deletions-present.txt"
check_contains "削除(利用者が残る): 不合格" "不合格" "$output"
run_check "削除(usersだけが残る)" 1 "$check_script" deletions "$work/deletions-other.txt"
check_contains "削除(usersだけが残る): usersは1、identitiesは0" "auth.users 1件、auth.identities 0件" "$output"
psql_run -q >/dev/null <<SQL
insert into auth.identities (provider_id, user_id, identity_data, provider, id)
values ('verify-checks-identity', '$other_id', '{}', 'email', '$identity_id');
SQL
run_check "削除(usersとidentitiesの両方が残る)" 1 "$check_script" deletions "$work/deletions-other.txt"
check_contains "削除(両方が残る): usersは1、identitiesは1" "auth.users 1件、auth.identities 1件" "$output"
psql_run -q -c "delete from auth.identities where id = '$identity_id'" >/dev/null
run_check "削除(残らない)" 0 "$check_script" deletions "$work/deletions-absent.txt"
check_contains "削除(残らない): 合格" "結果: 合格 1、不合格 0、判定できない 0" "$output"
psql_run -q >/dev/null <<SQL
begin;
set local session_replication_role = replica;
insert into auth.identities (provider_id, user_id, identity_data, provider, id)
values ('verify-checks-identity', '$absent_id', '{}', 'email', '$identity_id');
commit;
SQL
run_check "削除(identitiesだけが残る)" 1 "$check_script" deletions "$work/deletions-absent.txt"
check_contains "削除(identitiesだけが残る): usersは0、identitiesが残る" "auth.users 0件、auth.identities 1件" "$output"
psql_run -q -c "delete from auth.identities where id = '$identity_id'" >/dev/null
run_check "削除(空の一覧)" 0 "$check_script" deletions "$work/deletions-empty.txt"
run_check "削除(IDの形でない行)" 2 "$check_script" deletions "$work/deletions-malformed.txt"
check_contains "削除(IDの形でない行): 判定できない" "判定できない" "$output"
TARGET_URL=postgresql://postgres:postgres@127.0.0.1:$unused_port/postgres run_check "削除(DBへ接続できない)" 2 "$check_script" deletions "$work/deletions-absent.txt"
run_check "削除(一覧が無い)" 2 "$check_script" deletions "$work/no-such-file.txt"
mkdir "$work/deletions-directory"
run_check "削除(一覧がディレクトリ)" 2 "$check_script" deletions "$work/deletions-directory"
# DBへは接続できるが、利用者の表を読めない役割で、SQLが失敗する。
limited_url=${database_url/postgres:postgres@/authenticator:postgres@}
TARGET_URL=$limited_url run_check "削除(SQLの失敗)" 2 "$check_script" deletions "$work/deletions-absent.txt"
check_contains "削除(SQLの失敗): 判定できない" "判定できない	削除の記録の利用者" "$output"
TARGET_URL=postgresql://postgres:$dummy_password@127.0.0.1:$unused_port/postgres run_check "削除(接続の失敗の理由)" 2 "$check_script" deletions "$work/deletions-absent.txt"

# ---- 再開の前の確認 ----
pre_resume=("$check_script" pre-resume)
args_ok=(--round "$round_id" --owner "$owner_id" --other "$other_id" --endpoint "$endpoint")
SUPABASE_URL=$api_url run_check "再開の前(新しい本番環境。全て合格)" 0 "${pre_resume[@]}" --new "$work/deletions-absent.txt" "${args_ok[@]}"
check_contains "再開の前(新): 権限の合格" "合格	権限" "$output"
check_contains "再開の前(新): 手作業の項目" "手作業	認証の設定" "$output"
SUPABASE_URL=$api_url run_check "再開の前(既存の本番環境。Data APIが有効なら不合格)" 1 "${pre_resume[@]}" --old "$work/deletions-absent.txt" "${args_ok[@]}"
SUPABASE_URL=$(stub stop) CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "再開の前(既存の本番環境。止まったまま)" 0 "${pre_resume[@]}" --old "$work/deletions-absent.txt" "${args_ok[@]}"
SUPABASE_URL=$(stub stop) CHECK_STOP_STATUS=404 CHECK_STOP_CODE=STOPPED run_check "再開の前(新しい本番環境。止まったままは不合格)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" "${args_ok[@]}"
SUPABASE_URL=$(stub ok) run_check "再開の前(新しい本番環境。匿名の読み取りが通ると不合格)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" "${args_ok[@]}"
SUPABASE_URL=$api_url run_check "再開の前(削除の記録の利用者が残る)" 1 "${pre_resume[@]}" --new "$work/deletions-present.txt" "${args_ok[@]}"
SUPABASE_URL=$api_url run_check "再開の前(権限: 読めないはずの利用者が持ち主)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --round "$round_id" --owner "$owner_id" --other "$owner_id" --endpoint "$endpoint"
SUPABASE_URL=$api_url run_check "再開の前(送り先が違う)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --round "$round_id" --owner "$owner_id" --other "$other_id" --endpoint https://other.verify-checks.example.test
check_contains "再開の前(送り先が違う): 不合格" "不合格	削除の記録の送り先" "$output"
SUPABASE_URL=$api_url run_check "再開の前(--endpointが無い)" 2 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --round "$round_id" --owner "$owner_id" --other "$other_id"
check_contains "再開の前(--endpointが無い): 判定できない" "判定できない	削除の記録の送り先" "$output"
SUPABASE_URL=$api_url run_check "再開の前(--endpointがhttpsでない)" 2 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --round "$round_id" --owner "$owner_id" --other "$other_id" --endpoint http://insecure.example.test
SUPABASE_URL=$api_url run_check "再開の前(指定のラウンドが無い)" 2 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --round "$absent_id" --owner "$owner_id" --other "$other_id" --endpoint "$endpoint"
SUPABASE_URL=$api_url run_check "再開の前(指定の利用者が無い)" 2 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --round "$round_id" --owner "$absent_id" --other "$other_id" --endpoint "$endpoint"
SUPABASE_URL=$api_url run_check "再開の前(引数の誤り)" 2 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --round bad --owner "$owner_id" --other "$other_id"
SUPABASE_URL=$api_url TARGET_URL=postgresql://postgres:postgres@127.0.0.1:$unused_port/postgres run_check "再開の前(DBへ接続できない)" 2 "${pre_resume[@]}" --new "$work/deletions-absent.txt" "${args_ok[@]}"
SUPABASE_URL=$api_url run_check "再開の前(権限: 持ち主が読めない)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --round "$round_id" --owner "$other_id" --other "$other_id" --endpoint "$endpoint"
check_contains "再開の前(持ち主が読めない): 件数" "持ち主 0件" "$output"
psql_run -q -c "grant select on public.rounds to anon" >/dev/null
SUPABASE_URL=$api_url run_check "再開の前(権限: anonが読み取りを拒否されない)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" "${args_ok[@]}"
check_contains "再開の前(anon): 不合格の理由" "anon allowed" "$output"
psql_run -q -c "revoke select on public.rounds from anon" >/dev/null
TARGET_URL=$limited_url SUPABASE_URL=$api_url run_check "再開の前(SQLの失敗)" 2 "${pre_resume[@]}" --new "$work/deletions-absent.txt" "${args_ok[@]}"
check_contains "再開の前(SQLの失敗): DBの項目は判定できない" "判定できない	権限" "$output"
SUPABASE_URL=$api_url run_check "再開の前(不合格と判定できないが混ざると不合格)" 1 "${pre_resume[@]}" --new "$work/deletions-present.txt" --round "$round_id" --owner "$owner_id" --other "$other_id"
for kind in e500 html404 slow; do
  SUPABASE_URL=$(stub "$kind") run_check "再開の前(新。Data APIが$kind)" 2 "${pre_resume[@]}" --new "$work/deletions-absent.txt" "${args_ok[@]}"
  SUPABASE_URL=$(stub "$kind") run_check "再開の前(既存。Data APIが$kind)" 2 "${pre_resume[@]}" --old "$work/deletions-absent.txt" "${args_ok[@]}"
done
SUPABASE_URL=http://127.0.0.1:$unused_port run_check "再開の前(新。Data APIへの接続の失敗)" 2 "${pre_resume[@]}" --new "$work/deletions-absent.txt" "${args_ok[@]}"
SUPABASE_URL=$(stub ok) run_check "再開の前(既存。Data APIが2xx)" 1 "${pre_resume[@]}" --old "$work/deletions-absent.txt" "${args_ok[@]}"
SUPABASE_URL=$api_url run_check "再開の前(送り先の末尾の/だけが違う)" 0 "${pre_resume[@]}" --new "$work/deletions-absent.txt" --round "$round_id" --owner "$owner_id" --other "$other_id" --endpoint "$endpoint/"
psql_run -q -c "select vault.update_secret(id, new_name => 'verify_checks_moved_endpoint') from vault.secrets where name = 'account_deletion_log_endpoint'" >/dev/null
SUPABASE_URL=$api_url run_check "再開の前(送り先の行が無い)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" "${args_ok[@]}"
psql_run -q -c "select vault.update_secret(id, new_name => 'account_deletion_log_endpoint') from vault.secrets where name = 'verify_checks_moved_endpoint'" >/dev/null
# 送り先を'disabled'にした場合は不合格、鍵が空の場合も不合格。
psql_run -q -c "select vault.update_secret(id, 'disabled') from vault.secrets where name = 'account_deletion_log_endpoint'" >/dev/null
SUPABASE_URL=$api_url run_check "再開の前(送り先がdisabled)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" "${args_ok[@]}"
psql_run -q -c "select vault.update_secret(id, '$endpoint') from vault.secrets where name = 'account_deletion_log_endpoint'" \
  -c "select vault.update_secret(id, '') from vault.secrets where name = 'account_deletion_log_key'" >/dev/null
SUPABASE_URL=$api_url run_check "再開の前(鍵が空)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" "${args_ok[@]}"
psql_run -q -c "delete from vault.secrets where name = 'account_deletion_log_key'" >/dev/null
SUPABASE_URL=$api_url run_check "再開の前(鍵が無い)" 1 "${pre_resume[@]}" --new "$work/deletions-absent.txt" "${args_ok[@]}"
check "送り先へ要求を送らない(送り先の代わりのサーバーへの接続が0)" 0 "$(cat "$work/sink-connections" 2>/dev/null | wc -c)"

# ---- データを変えないこと、秘密の値を出さないこと ----
after=$(all_rows)
check "データを変えない(全ての表の指紋)" "$before" "$after"
secret_leaks=""
for secret in "$anon_key" "$fake_publishable_key" "$database_url" "$vault_key_value" "$dummy_password" "$owner_id" "$other_id"; do
  if grep -qF -- "$secret" "$work/all-output.txt"; then secret_leaks+=" [${secret:0:12}...]"; fi
done
check "出力に秘密の値と利用者のIDが無い" "" "$secret_leaks"
# 秘密の鍵を読まない。
check "service_roleの鍵を使わない" 0 "$(grep -cE 'SERVICE_ROLE|sb_secret' recovery/scripts/check-recovery.sh recovery/scripts/check-*.sql | awk -F: '{ sum += $2 } END { print sum + 0 }')"

# ---- 確認のスクリプトは、読み取り専用で、書き込まず、TLSの検証を外さない ----
for sql_file in recovery/scripts/check-deletions.sql recovery/scripts/check-pre-resume.sql; do
  check "$sql_file: 読み取り専用のトランザクションで始まる" 1 "$(grep -c 'begin transaction read only' "$sql_file")"
  check "$sql_file: ROLLBACKで終わる" rollback "$(grep -v '^\s*--' "$sql_file" | grep -v '^\s*$' | tail -n 1 | tr -d ';' | tr 'A-Z' 'a-z')"
  check "$sql_file: 書き込み・作成の文が無い" 0 "$(grep -v '^\s*--' "$sql_file" | grep -ciE '^\s*(insert|update|delete|create|drop|alter|truncate|grant|commit)\b')"
done
check "check-recovery.shは、TLSの検証を外さない(curlに-k、--insecureが無い)" 0 "$(grep -cE '(^|[ "(])-[A-Za-z]*k[A-Za-z]*([ "]|$)|--insecure' recovery/scripts/check-recovery.sh)"
check "check-writeback.sqlは書き込まず確定もしない" 0 "$(grep -v '^\s*--' recovery/scripts/check-writeback.sql | grep -ciE '^\s*(insert|update|delete|create|drop|alter|truncate|commit|rollback)\b')"

# ---- 書き戻しの確かめ(check-writeback.sql) ----
writeback() { # writeback <トランザクションの中身> => 終了コードと出力
  psql "$database_url" -X -At -v ON_ERROR_STOP=1 >"$work/writeback.out" 2>&1 <<SQL
begin;
create temp table writeback_rounds (round_id uuid primary key) on commit drop;
insert into writeback_rounds values ('$round_id');
$1
\ir $repo_root/recovery/scripts/check-writeback.sql
commit;
SQL
}
failed_status() { if (($1 != 0)); then echo 失敗; else echo 成功; fi; }
round_name() { psql_run -c "select name from public.rounds where id = '$round_id'"; }
revision_of() { psql_run -c "select revision from public.rounds where id = '$round_id'"; }

status=0
writeback "update public.rounds set name = 'Verify Checks' where id = '$round_id';" || status=$?
check "書き戻しの確かめ(合格): 確定する" 0 "$status"
check_contains "書き戻しの確かめ(合格): 判定" "合格: revisionと変更履歴の最大" "$(cat "$work/writeback.out")"

before_revision=$(revision_of)
status=0
writeback "update public.rounds set name = 'Changed', revision = revision + 1 where id = '$round_id';" || status=$?
check "書き戻しの確かめ(変更履歴が無いrevision): 失敗する" 失敗 "$(failed_status "$status")"
check_contains "書き戻しの確かめ(変更履歴が無いrevision): 不合格" "不合格: revisionと変更履歴の最大" "$(cat "$work/writeback.out")"
check "書き戻しの確かめ(変更履歴が無いrevision): 確定しない" "Verify Checks:$before_revision" "$(round_name):$(revision_of)"

# 距離と矢の、どちらか1対象だけのrevisionの不一致。
for target in "distances:round_id = '$round_id'" "shots:round_id = '$round_id'"; do
  table=${target%%:*}
  rows_before=$(all_rows)
  status=0
  writeback "update public.$table set revision = revision + 1 where ${target#*:};" || status=$?
  check "書き戻しの確かめ($tableのrevisionの不一致): 失敗する" 失敗 "$(failed_status "$status")"
  check_contains "書き戻しの確かめ($tableのrevisionの不一致): 1件の不合格" "等しくない行が 1 件あります" "$(cat "$work/writeback.out")"
  check "書き戻しの確かめ($tableのrevisionの不一致): 全ての表が変わらない" "$rows_before" "$(all_rows)"
done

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
anomaly 範囲の外の所有者のいないラウンド "insert into public.rounds (id, name, date, format, bow_type, status) values ('$orphan_round_id', 'orphan', current_date, 'outdoor', 'recurve', 'completed');"

# 失敗の後に、同じトランザクションでcommitを続けても、何も確定しない。
# commit_anyway <名前> <範囲の一時表を作る文>
commit_anyway() {
  local rows_before
  rows_before=$(all_rows)
  psql "$database_url" -X -At >"$work/writeback.out" 2>&1 <<SQL
begin;
$2
update public.rounds set name = 'Changed', revision = revision + 1 where id = '$round_id';
\ir $repo_root/recovery/scripts/check-writeback.sql
commit;
SQL
  check_contains "書き戻しの確かめ($1の後のcommit): rollbackになる" ROLLBACK "$(cat "$work/writeback.out")"
  check "書き戻しの確かめ($1の後のcommit): 全ての表が変わらない" "$rows_before" "$(all_rows)"
}
scope="create temp table writeback_rounds (round_id uuid primary key) on commit drop;
insert into writeback_rounds values ('$round_id');"
commit_anyway 不合格 "$scope"
commit_anyway 範囲の一時表が無い判定できない ""
commit_anyway SQLの失敗 "create temp table writeback_rounds (wrong_column integer) on commit drop;"

status=0
psql "$database_url" -X -At -v ON_ERROR_STOP=1 >"$work/writeback.out" 2>&1 <<SQL || status=$?
begin;
update public.rounds set name = 'Changed' where id = '$round_id';
\ir $repo_root/recovery/scripts/check-writeback.sql
commit;
SQL
check "書き戻しの確かめ(範囲の一時表が無い): 失敗する" 失敗 "$(failed_status "$status")"
check_contains "書き戻しの確かめ(範囲の一時表が無い): 判定できない" "判定できない" "$(cat "$work/writeback.out")"
check "書き戻しの確かめ(範囲の一時表が無い): 確定しない" "Verify Checks" "$(round_name)"

if ((failures > 0)); then
  echo "確認のスクリプトの検証が $failures 件失敗しました" >&2
  exit 1
fi
echo "確認のスクリプトの検証を終えました"
