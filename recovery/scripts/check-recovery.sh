#!/usr/bin/env bash
# 復旧の確認(recovery/mechanism.md)。確かめるだけで、書き込まない。復旧の操作(停止、復元、書き戻し、切り替え、再開)はしない。
# 項目ごとに「合格」「不合格」「判定できない」と理由を1行で出す。合格は、条件を満たすと確かめられた場合だけにする。
# 終了コード: 不合格があれば1、不合格が無く判定できないがあれば2、全て合格なら0。引数の誤りも2。
#
# 使い方:
#   SUPABASE_URL=... SUPABASE_ANON_KEY=... check-recovery.sh stopped [--auth]
#   TARGET_URL=... check-recovery.sh deletions <deletions.txt>
#   TARGET_URL=... SUPABASE_URL=... SUPABASE_ANON_KEY=... check-recovery.sh pre-resume --old|--new <deletions.txt> \
#     --round <ラウンドID> --owner <利用者ID> --other <利用者ID> --endpoint <WorkerのURL>
# 環境変数 CHECK_TIMEOUT(秒。既定15)で、HTTPの要求の待ち時間を変える。
# 秘密の鍵(service_roleなど)は使わない。接続文字列、キー、Vaultの値、利用者のIDは出さない。
set -uo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
timeout_seconds=${CHECK_TIMEOUT:-15}

# Data APIを無効にしたときにSupabaseが返す応答の形。まだ確かめていないため空にする(recovery/mechanism.md)。
# 空の間は、停止の合格を出さない。既知の稼働の応答は不合格、それ以外は判定できないにする。
# 決めたら、HTTPの状態(例: 404)とエラーの識別子(本文のcode。例: PGRST000)の組を入れる。
STOP_STATUS=${CHECK_STOP_STATUS-}
STOP_CODE=${CHECK_STOP_CODE-}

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

# probe <メソッド> <経路> => http_status、http_code(本文のcode)、http_failure を設定する。本文と接続先は出さない。
http_status="" http_code="" http_failure=""
probe() {
  local method=$1 path=$2 body_file out
  http_status="" http_code="" http_failure=""
  body_file=$(mktemp)
  local -a args=(-sS --max-time "$timeout_seconds" -o "$body_file" -w '%{http_code}' -X "$method"
    -H "apikey: $SUPABASE_ANON_KEY" -H "Authorization: Bearer $SUPABASE_ANON_KEY")
  if [[ $method == POST ]]; then args+=(-H 'Content-Type: application/json' -d '{}'); fi
  if out=$(curl "${args[@]}" "${SUPABASE_URL%/}$path" 2>/dev/null); then
    http_status=$out
    http_code=$(jq -r 'if type == "object" then (.code // .error_code // "" | tostring) else "" end' "$body_file" 2>/dev/null || true)
  else
    http_failure=1
  fi
  rm -f "$body_file"
}

describe() { # 理由に出すのは、HTTPの状態とエラーの識別子だけ。
  echo "HTTP ${http_status}${http_code:+、code ${http_code}}"
}

is_stop_response() {
  [[ -n $STOP_STATUS && -n $STOP_CODE && $http_status == "$STOP_STATUS" && $http_code == "$STOP_CODE" ]]
}

# classify_stopped <項目> <表かRPCか(data|auth)>: 止まっているべき入口の判定。
classify_stopped() {
  local item=$1 kind=$2
  if [[ -n $http_failure ]]; then
    report 判定できない "$item" "要求が届きませんでした(接続の失敗、TLSの失敗、時間切れ)"
  elif [[ $http_status != [0-9][0-9][0-9] ]]; then
    report 判定できない "$item" "想定外の応答"
  elif is_stop_response; then
    report 合格 "$item" "停止の応答です($(describe))"
  elif [[ $http_status == 2* ]]; then
    report 不合格 "$item" "要求が通りました($(describe))。止まっていません"
  elif [[ $kind == data && $http_status == 4* && $http_code =~ ^(PGRST[0-9]+|[0-9A-Z]{5})$ ]]; then
    report 不合格 "$item" "PostgRESTかDBのエラーです($(describe))。要求が届いています"
  else
    report 判定できない "$item" "停止の応答か判定できません($(describe))"
  fi
}

require_http_env() {
  [[ -n ${SUPABASE_URL:-} && -n ${SUPABASE_ANON_KEY:-} ]] || usage_error "SUPABASE_URLとSUPABASE_ANON_KEYが要ります"
  [[ $SUPABASE_URL == https://* || $SUPABASE_URL == http://127.0.0.1* || $SUPABASE_URL == http://localhost* ]] ||
    usage_error "SUPABASE_URLはhttps://で始まる値にしてください"
}

check_data_api_stopped() { # check_data_api_stopped <項目の接頭辞>
  probe GET '/rest/v1/rounds?select=id&limit=1'
  classify_stopped "$1 表(rounds)の読み取り" data
  probe POST '/rest/v1/rpc/readable_round_ids'
  classify_stopped "$1 RPC(readable_round_ids)" data
}

check_auth_stopped() {
  probe GET '/auth/v1/settings'
  classify_stopped "認証の入口(/auth/v1/settings)" auth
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
[[ -n $subcommand ]] || usage_error "サブコマンドがありません(stopped、deletions、pre-resume)"
shift

case $subcommand in
  stopped)
    with_auth=""
    for argument in "$@"; do
      [[ $argument == --auth ]] && with_auth=1 || usage_error "不明な引数です"
    done
    require_http_env
    check_data_api_stopped "Data API"
    if [[ -n $with_auth ]]; then check_auth_stopped; fi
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
    round="" owner="" other="" endpoint=""
    while (($# > 0)); do
      case $1 in
        --round) round=${2:-}; shift 2 || usage_error "--roundの値がありません" ;;
        --owner) owner=${2:-}; shift 2 || usage_error "--ownerの値がありません" ;;
        --other) other=${2:-}; shift 2 || usage_error "--otherの値がありません" ;;
        --endpoint) endpoint=${2:-}; shift 2 || usage_error "--endpointの値がありません" ;;
        *) usage_error "不明な引数です" ;;
      esac
    done
    [[ $round =~ $uuid_pattern && $owner =~ $uuid_pattern && $other =~ $uuid_pattern ]] ||
      usage_error "--round、--owner、--otherにはIDを指定してください"
    require_http_env
    check_deletions "削除の記録の利用者" "$deletions_file"
    # 権限と削除の記録の送り先(DB)。
    endpoint_valid=""
    [[ $endpoint == https://* ]] && endpoint_valid=$endpoint
    permission_item="権限(持ち主、読めない利用者、anon)"
    destination_item="削除の記録の送り先(Vaultの2件)"
    if ! run_sql check-pre-resume.sql -v "round=$round" -v "owner=$owner" -v "other=$other" -v "endpoint=$endpoint_valid"; then
      report 判定できない "$permission_item" "DBへの接続かSQLが失敗しました"
      report 判定できない "$destination_item" "DBへの接続かSQLが失敗しました"
    else
      if [[ $(result_value round_exists) != t || $(result_value owner_exists) != t || $(result_value other_exists) != t ]]; then
        report 判定できない "$permission_item" "指定のラウンドか利用者が復元先にありません"
      elif [[ $(result_value owner_reads) == 1 && $(result_value other_reads) == 0 && $(result_value anon) == denied ]]; then
        report 合格 "$permission_item" "持ち主は1件、読めない利用者は0件、anonは権限の拒否"
      else
        report 不合格 "$permission_item" "持ち主 $(result_value owner_reads)件、読めない利用者 $(result_value other_reads)件、anon $(result_value anon)"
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
      item="Data APIの状態(有効で、匿名の読み取りが拒否される)"
      if [[ -n $http_failure ]]; then
        report 判定できない "$item" "要求が届きませんでした(接続の失敗、TLSの失敗、時間切れ)"
      elif [[ $http_status != [0-9][0-9][0-9] ]]; then
        report 判定できない "$item" "想定外の応答"
      elif is_stop_response; then
        report 不合格 "$item" "停止の応答です($(describe))。止まったままです"
      elif [[ $http_status == 2* ]]; then
        report 不合格 "$item" "匿名の読み取りが通りました($(describe))"
      elif [[ $http_status == 4* && $http_code == 42501 ]]; then
        report 合格 "$item" "DBの権限で拒否されました($(describe))"
      else
        report 判定できない "$item" "判定できません($(describe))"
      fi
    fi
    # 手で確かめる項目。判定と終了コードに数えない。
    printf '手作業\t%s\t%s\n' "認証サービスの読み取り" "recovery/README.mdの「復旧結果の非破壊検証」"
    printf '手作業\t%s\t%s\n' "認証の設定" "recovery/README.mdの「復旧結果の非破壊検証」"
    ;;
  *)
    usage_error "不明なサブコマンドです"
    ;;
esac

finish
