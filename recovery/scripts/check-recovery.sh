#!/usr/bin/env bash
# 復旧の確認(recovery/mechanism.md)。確かめるだけで、書き込まない。復旧の操作(停止、復元、書き戻し、切り替え、再開)はしない。
# 項目ごとに「合格」「不合格」「判定できない」と理由を1行で出す。合格は、条件を満たすと確かめられた場合だけにする。
# 終了コード: 不合格があれば1、不合格が無く判定できないがあれば2、全て合格なら0。引数の誤りも2。
#
# 使い方:
#   TARGET_URL=... SUPABASE_URL=... SUPABASE_ANON_KEY=... check-recovery.sh stopped [--auth]
#   SUPABASE_URL=... SUPABASE_ANON_KEY=... check-recovery.sh resumed
#   TARGET_URL=... check-recovery.sh deletions <deletions.txt>
#   TARGET_URL=... SUPABASE_URL=... SUPABASE_ANON_KEY=... check-recovery.sh pre-resume --old|--new <deletions.txt> --endpoint <WorkerのURL>
# 環境変数 CHECK_TIMEOUT(秒。既定15)で、HTTPの要求とDBへの接続の待ち時間を変える。
# 環境変数 CHECK_AUTH_KEY_VERIFIED=1 は、呼び出し側が「同じ公開キーで認証の入口の稼働を確かめた」ことを渡す(stopped --auth の合格の前提)。
# 秘密の鍵(service_roleなど)は使わない。接続文字列、キー、Vaultの値、利用者のIDは出さない。
# HTTPの要求で、公開キーはapikeyだけで送る。利用者のJWTは不要。
set -uo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
timeout_seconds=${CHECK_TIMEOUT:-15}

# 止めたときにSupabaseが返す応答の形(recovery/mechanism.md)。入口ごとに、観測した応答だけを定数にする。
# Data APIを無効にしたとき: HTTPの状態と本文のcode。
DATA_STOP_STATUS=503
DATA_STOP_CODE=PGRST002
# 公開キーを削除したとき(全ての入口): HTTPの状態と本文のmessage。本文にcodeとerror_codeが無い。
KEY_STOP_STATUS=401
KEY_STOP_MESSAGE='Unregistered API key'
# 公開するスキーマがpublicだけのときの、存在しないスキーマの要求への応答。
SCHEMA_CODE=PGRST106
SCHEMA_HINT='Only the following schemas are exposed: public'

passed=0
failed=0
undetermined=0

report() { # report <判定> <項目> <理由>
  case $1 in
    合格) passed=$((passed + 1)) ;;
    不合格) failed=$((failed + 1)) ;;
    判定できない) undetermined=$((undetermined + 1)) ;;
  esac
  printf '%s\t%s\t%s\n' "$1" "$2" "$3"
}

usage_error() {
  echo "引数の誤り: $1" >&2
  echo "使い方は、このファイルの先頭の注を参照してください" >&2
  exit 2
}

finish() {
  printf '結果: 合格 %d、不合格 %d、判定できない %d\n' "$passed" "$failed" "$undetermined"
  if ((failed > 0)); then exit 1; fi
  if ((undetermined > 0)); then exit 2; fi
  exit 0
}

uuid_pattern='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'

# probe <メソッド> <経路> [追加のヘッダー] => http_status、http_code(本文のcodeかerror_code)、http_message、http_hint、http_failure を設定する。
# 本文と接続先は出さない。
http_status="" http_code="" http_message="" http_hint="" http_failure=""
probe() {
  local method=$1 path=$2 header=${3-} body_file out
  http_status="" http_code="" http_message="" http_hint="" http_failure=""
  body_file=$(mktemp)
  local -a args=(-sS --max-time "$timeout_seconds" -o "$body_file" -w '%{http_code}' -X "$method"
    -H "apikey: $SUPABASE_ANON_KEY")
  if [[ $method == POST ]]; then args+=(-H 'Content-Type: application/json' -d '{}'); fi
  if [[ -n $header ]]; then args+=(-H "$header"); fi
  # DBのパスワードは、curlへは渡さない。
  if out=$(env -u PGPASSWORD curl "${args[@]}" "${SUPABASE_URL%/}$path" 2>/dev/null); then
    http_status=$out
    http_code=$(body_field '.code // .error_code' "$body_file")
    http_message=$(body_field '.message' "$body_file")
    http_hint=$(body_field '.hint' "$body_file")
  else
    http_failure=1
  fi
  rm -f "$body_file"
}

body_field() { # body_field <jqの式> <本文のファイル>: 本文がオブジェクトで、値が文字列か数のときだけ出す。
  jq -r "if type == \"object\" then ($1) as \$value | if (\$value | type) == \"string\" or (\$value | type) == \"number\" then \$value else \"\" end else \"\" end" "$2" 2>/dev/null || true
}

describe() { # 理由に出すのは、HTTPの状態とエラーの識別子だけ。
  echo "HTTP ${http_status}${http_code:+、code ${http_code}}"
}

is_data_stop_response() { # Data APIを無効にしたときの応答か。
  [[ $http_status == "$DATA_STOP_STATUS" && $http_code == "$DATA_STOP_CODE" ]]
}

is_key_stop_response() { # 公開キーが拒否されたときの応答か。
  [[ $http_status == "$KEY_STOP_STATUS" && -z $http_code && $http_message == "$KEY_STOP_MESSAGE" ]]
}

unreachable() { # 応答を読めなければ、判定できないを出して0を返す。
  if [[ -n $http_failure ]]; then
    report 判定できない "$1" "要求が届きませんでした(接続の失敗、TLSの失敗、時間切れ)"
  elif [[ $http_status != [0-9][0-9][0-9] ]]; then
    report 判定できない "$1" "想定外の応答"
  else
    return 1
  fi
}

# DBへ読み取り専用で接続できるか。Data APIの停止の応答は、DBの障害でも同じ形になるため、停止の合格の根拠にする。
# 停止の応答を見たときに、1回だけ確かめる。
database_reachable=""
database_is_reachable() {
  if [[ -z $database_reachable ]]; then
    if PGCONNECT_TIMEOUT=$timeout_seconds psql "$TARGET_URL" -X -q -At -v ON_ERROR_STOP=1 \
      -c 'begin transaction read only' -c 'select 1' -c 'rollback' >/dev/null 2>&1; then
      database_reachable=yes
    else
      database_reachable=no
    fi
  fi
  [[ $database_reachable == yes ]]
}

# classify_data_stopped <項目>: 止まっているべきData APIの入口の判定。
classify_data_stopped() {
  local item=$1
  if unreachable "$item"; then
    return
  elif is_data_stop_response; then
    if database_is_reachable; then
      report 合格 "$item" "停止の応答で、DBへは接続できます($(describe))"
    else
      report 判定できない "$item" "停止の応答ですが、DBに接続できない(DBの障害でも同じ応答になる)($(describe))"
    fi
  elif is_key_stop_response; then
    report 判定できない "$item" "公開キーが拒否されています($(describe))。Data APIは画面で確かめてください"
  elif [[ $http_status == 2* ]]; then
    report 不合格 "$item" "要求が通りました($(describe))。止まっていません"
  elif [[ $http_status == 4* && $http_code =~ ^(PGRST[0-9]+|[0-9A-Z]{5})$ ]]; then
    report 不合格 "$item" "PostgRESTかDBのエラーです($(describe))。要求が届いています"
  else
    report 判定できない "$item" "停止の応答か判定できません($(describe))"
  fi
}

# classify_data_resumed <項目>: 有効で、匿名の要求がDBの権限で拒否されるべきData APIの入口の判定。
classify_data_resumed() {
  local item=$1
  if unreachable "$item"; then
    return
  elif is_data_stop_response; then
    report 不合格 "$item" "停止の応答です($(describe))。止まったままです"
  elif is_key_stop_response; then
    report 判定できない "$item" "公開キーが拒否されています($(describe))"
  elif [[ $http_status == 2* ]]; then
    report 不合格 "$item" "匿名の要求が通りました($(describe))"
  elif [[ $http_status == 4* && $http_code == 42501 ]]; then
    report 合格 "$item" "DBの権限で拒否されました($(describe))"
  else
    report 判定できない "$item" "判定できません($(describe))"
  fi
}

require_http_env() {
  [[ -n ${SUPABASE_URL:-} && -n ${SUPABASE_ANON_KEY:-} ]] || usage_error "SUPABASE_URLとSUPABASE_ANON_KEYが要ります"
  [[ $SUPABASE_URL == https://* || $SUPABASE_URL == http://127.0.0.1* || $SUPABASE_URL == http://localhost* ]] ||
    usage_error "SUPABASE_URLはhttps://で始まる値にしてください"
}

check_data_api_stopped() { # check_data_api_stopped <項目の接頭辞>
  probe GET '/rest/v1/rounds?select=id&limit=1'
  classify_data_stopped "$1 表(rounds)の読み取り"
  probe POST '/rest/v1/rpc/readable_round_ids'
  classify_data_stopped "$1 RPC(readable_round_ids)"
}

auth_item="認証の入口(/auth/v1/settings)"

check_auth_stopped() {
  probe GET '/auth/v1/settings'
  if unreachable "$auth_item"; then
    return
  elif is_key_stop_response; then
    # 誤ったキーも同じ応答になるため、同じキーで稼働を確かめた記録を前提にする。
    if [[ ${CHECK_AUTH_KEY_VERIFIED:-} == 1 ]]; then
      report 合格 "$auth_item" "公開キーが拒否されています($(describe))"
    else
      report 判定できない "$auth_item" "公開キーが拒否されていますが、同じキーで稼働を確かめた記録がありません($(describe))"
    fi
  elif [[ $http_status == 2* ]]; then
    report 不合格 "$auth_item" "要求が通りました($(describe))。止まっていません"
  else
    report 判定できない "$auth_item" "停止の応答か判定できません($(describe))"
  fi
}

check_auth_resumed() {
  probe GET '/auth/v1/settings'
  if unreachable "$auth_item"; then
    return
  elif [[ $http_status == 200 ]]; then
    report 合格 "$auth_item" "要求が通りました($(describe))"
  elif is_key_stop_response; then
    report 判定できない "$auth_item" "公開キーが拒否されています($(describe))"
  else
    report 判定できない "$auth_item" "判定できません($(describe))"
  fi
}

# 公開するスキーマ。存在しないスキーマを指定した要求への応答のhintが、公開しているスキーマを全て並べる。
check_exposed_schemas() {
  local item="公開するスキーマ(publicだけ)"
  probe GET '/rest/v1/rounds?limit=0' 'Accept-Profile: x_schema_check'
  if unreachable "$item"; then
    return
  elif [[ $http_code == "$SCHEMA_CODE" && $http_hint == "$SCHEMA_HINT" ]]; then
    report 合格 "$item" "公開しているのはpublicだけです($(describe))"
  elif [[ $http_code == "$SCHEMA_CODE" && -n $http_hint ]]; then
    report 不合格 "$item" "public以外のスキーマを公開しているか、publicを公開していません($(describe))"
  elif is_key_stop_response; then
    report 判定できない "$item" "公開キーが拒否されています($(describe))"
  else
    report 判定できない "$item" "公開しているスキーマを読めません($(describe))"
  fi
}

# read_ids <ファイル>: 利用者IDをカンマでつないで ids に入れる。形の誤りがあれば1を返す。
ids=""
read_ids() {
  local line='' list=()
  [[ -f $1 && -r $1 ]] || return 1
  while IFS= read -r line || [[ -n $line ]]; do
    line=${line%$'\r'}
    [[ -z $line ]] && continue
    [[ $line =~ $uuid_pattern ]] || return 1
    list+=("$line")
  done <"$1"
  ids=$(IFS=,; echo "${list[*]-}")
}

# run_sql <SQLファイル> [psqlの引数...]: RESULT行を sql_output に入れる。失敗したら1。
sql_output=""
run_sql() {
  local file=$1 out
  shift
  [[ -n ${TARGET_URL:-} ]] || usage_error "TARGET_URLが要ります"
  if out=$(psql "$TARGET_URL" -X -q -At -v ON_ERROR_STOP=1 "$@" -f "$script_dir/$file" 2>&1 >/dev/null); then
    sql_output=$(printf '%s\n' "$out" | sed -n 's/^.*NOTICE:  RESULT //p')
    return 0
  fi
  sql_output=""
  return 1
}

result_value() { # result_value <キー>
  printf '%s\n' "$sql_output" | sed -n "s/^$1=//p" | head -n 1
}

check_deletions() { # check_deletions <項目名> <ファイル>
  local item=$1 users identities
  if ! read_ids "$2"; then
    report 判定できない "$item" "一覧を読めないか、利用者IDの形でない行があります"
    return
  fi
  if ! run_sql check-deletions.sql -v "ids=$ids"; then
    report 判定できない "$item" "DBへの接続かSQLが失敗しました"
    return
  fi
  users=$(result_value users)
  identities=$(result_value identities)
  if ! [[ $users =~ ^[0-9]+$ && $identities =~ ^[0-9]+$ ]]; then
    report 判定できない "$item" "件数を読めませんでした"
  elif ((users == 0 && identities == 0)); then
    report 合格 "$item" "auth.users 0件、auth.identities 0件"
  else
    report 不合格 "$item" "auth.users ${users}件、auth.identities ${identities}件が残っています"
  fi
}

subcommand=${1:-}
[[ -n $subcommand ]] || usage_error "サブコマンドがありません(stopped、resumed、deletions、pre-resume)"
shift

case $subcommand in
  stopped)
    with_auth=""
    for argument in "$@"; do
      [[ $argument == --auth ]] && with_auth=1 || usage_error "不明な引数です"
    done
    require_http_env
    [[ -n ${TARGET_URL:-} ]] || usage_error "TARGET_URLが要ります(停止の合格には、DBへ接続できることの確かめが要ります)"
    check_data_api_stopped "Data API"
    if [[ -n $with_auth ]]; then check_auth_stopped; fi
    ;;
  resumed)
    [[ $# -eq 0 ]] || usage_error "不明な引数です"
    require_http_env
    probe GET '/rest/v1/rounds?select=id&limit=1'
    classify_data_resumed "Data API 表(rounds)の読み取り"
    probe POST '/rest/v1/rpc/readable_round_ids'
    classify_data_resumed "Data API RPC(readable_round_ids)"
    check_auth_resumed
    check_exposed_schemas
    ;;
  deletions)
    [[ $# -eq 1 ]] || usage_error "deletions <deletions.txt>"
    check_deletions "削除の記録の利用者" "$1"
    ;;
  pre-resume)
    mode=${1:-}
    [[ $mode == --old || $mode == --new ]] || usage_error "--old か --new を最初に指定してください"
    shift
    deletions_file=${1:-}
    [[ -n $deletions_file ]] || usage_error "削除の記録の一覧(deletions.txt)がありません"
    shift
    endpoint=""
    while (($# > 0)); do
      case $1 in
        --endpoint) endpoint=${2:-}; shift 2 || usage_error "--endpointの値がありません" ;;
        *) usage_error "不明な引数です" ;;
      esac
    done
    require_http_env
    check_deletions "削除の記録の利用者" "$deletions_file"
    # 権限と削除の記録の送り先(DB)。確かめる記録と利用者は、SQLが復元先から選ぶ。IDは出さない。
    endpoint_valid=""
    [[ $endpoint == https://* ]] && endpoint_valid=$endpoint
    permission_item="権限(持ち主、読めない利用者、anon)"
    destination_item="削除の記録の送り先(Vaultの2件)"
    if ! run_sql check-pre-resume.sql -v "endpoint=$endpoint_valid"; then
      report 判定できない "$permission_item" "DBへの接続かSQLが失敗しました"
      report 判定できない "$destination_item" "DBへの接続かSQLが失敗しました"
    else
      owner_reads=$(result_value owner_reads)
      other_reads=$(result_value other_reads)
      anon=$(result_value anon)
      if [[ $(result_value round_found) != t ]]; then
        if [[ $anon == denied ]]; then
          report 合格 "$permission_item" "該当なし(論理削除されていない記録がありません)。anonは権限の拒否"
        else
          report 不合格 "$permission_item" "anon $anon"
        fi
      elif [[ $(result_value other_found) != t ]]; then
        if [[ $owner_reads == 1 && $anon == denied ]]; then
          report 合格 "$permission_item" "持ち主は1件、読めない利用者は該当なし、anonは権限の拒否"
        else
          report 不合格 "$permission_item" "持ち主 $owner_reads、読めない利用者 該当なし、anon $anon"
        fi
      elif [[ $owner_reads == 1 && $other_reads == 0 && $anon == denied ]]; then
        report 合格 "$permission_item" "持ち主は1件、読めない利用者は0件、anonは権限の拒否"
      else
        report 不合格 "$permission_item" "持ち主 $owner_reads、読めない利用者 $other_reads、anon $anon"
      fi
      if [[ -z $endpoint_valid ]]; then
        report 判定できない "$destination_item" "--endpointがないか、https://で始まっていません"
      elif [[ $(result_value destination_endpoint_present) != t || $(result_value destination_key_present) != t ]]; then
        report 不合格 "$destination_item" "Vaultの2件のうち、送り先か鍵がないか、鍵が空です"
      elif [[ $(result_value destination_matches) == t ]]; then
        report 合格 "$destination_item" "送り先が--endpointと一致し、鍵があります"
      else
        report 不合格 "$destination_item" "送り先が--endpointと違います"
      fi
    fi
    # Data APIの状態。
    if [[ $mode == --old ]]; then
      check_data_api_stopped "Data APIの状態(止まったまま)"
    else
      probe GET '/rest/v1/rounds?select=id&limit=1'
      classify_data_resumed "Data APIの状態(有効で、匿名の読み取りが拒否される)"
      check_exposed_schemas
    fi
    # 手で確かめる項目。判定と終了コードに数えない。
    manual="recovery/procedures/05_resume.md の3-2(認証の設定の表)"
    if [[ $mode == --new ]]; then manual="recovery/procedures/06_switch.md の6-2(認証の設定の表)"; fi
    printf '手作業\t%s\t%s\n' "認証サービスの読み取り" "$manual"
    printf '手作業\t%s\t%s\n' "認証の設定" "$manual"
    ;;
  *)
    usage_error "不明なサブコマンドです"
    ;;
esac

finish
