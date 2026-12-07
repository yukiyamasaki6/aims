# shellcheck shell=bash
# 復旧用のシェル(recovery/mechanism.md)。復旧の端末で `source recovery/scripts/shell.sh` として読み、`recovery <操作>` で使う。
# 手順は recovery/procedures/ にあり、手順から呼ぶ操作は `recovery --list` が出す。
#
# 決まり:
# - 秘密(DBのパスワード、R2の値、ageの鍵、Vaultの値)は、exportしないシェルの変数か関数のローカル変数にだけ置く。
#   引数、画面、ファイル、履歴に出さず、子プロセスへは、その呼び出しの間だけ環境変数かプロセス置換で渡す。
# - 作業データは、クローンの .recovery-work/ にだけ置く。進み具合は .recovery-work/state に KEY=value で持ち、読むときは実行しない。
# - 各操作は、最後に `OK <内容>` か `NG <理由>` を1行出す。終了状態は、OKなら0、NGなら0以外。
# - 呼び出し元のシェルの errexit、nounset、pipefail は変えない(操作の中だけで pipefail を使う)。

if [[ -z ${BASH_VERSION-} ]] || ((BASH_VERSINFO[0] < 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] < 4))); then
  echo 'NG bash 4.4以上で読んでください' >&2
  # shellcheck disable=SC2317
  return 1 2>/dev/null || exit 1
fi

set +o history
set +x +v
umask 077

_RECOVERY_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
_RECOVERY_SCRIPTS=$_RECOVERY_ROOT/recovery/scripts
_RECOVERY_WORK=$_RECOVERY_ROOT/.recovery-work
_RECOVERY_BUCKET=aims-backup
_RECOVERY_LOCAL_NAME=aims-recovery
_RECOVERY_LOCAL_PORT=55422
_RECOVERY_LOCAL_URL=postgresql://postgres@127.0.0.1:$_RECOVERY_LOCAL_PORT/postgres

for _recovery_dir in "$_RECOVERY_ROOT/node_modules/.bin" "$HOME/.local/aws-cli/bin"; do
  case ":$PATH:" in
    *":$_recovery_dir:"*) ;;
    *) PATH=$_recovery_dir:$PATH ;;
  esac
done
unset _recovery_dir
export PATH

# R2(S3互換)をAWS CLIで読むための、秘密でない設定。
export AWS_DEFAULT_REGION=auto AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
unset AWS_PROFILE AWS_SESSION_TOKEN

# 入力した値。プロジェクトのIDごとに持つ(本番と新しいプロジェクトの役割は、状態のIDから決まる)。読み直しても消さない。
declare -gA _RECOVERY_KEY _RECOVERY_DB _RECOVERY_PW _RECOVERY_DB_OK _RECOVERY_TOOL_OK
: "${_RECOVERY_R2_ENDPOINT=}" "${_RECOVERY_R2_ID=}" "${_RECOVERY_R2_SECRET=}" "${_RECOVERY_R2_OK=}" "${_RECOVERY_AGE=}"
: "${_RECOVERY_WORKER=}" "${_RECOVERY_VAULT_ENDPOINT=}" "${_RECOVERY_VAULT_KEY=}"
export -n _RECOVERY_KEY _RECOVERY_DB _RECOVERY_PW _RECOVERY_R2_ENDPOINT _RECOVERY_R2_ID _RECOVERY_R2_SECRET _RECOVERY_AGE \
  _RECOVERY_WORKER _RECOVERY_VAULT_ENDPOINT _RECOVERY_VAULT_KEY

# 操作の振り分けの表。手順から呼ぶ形(操作と、対象を選ぶ最初の引数)を1行ずつ持つ。
# 「操作」は _recovery_op_<操作(-は_)> を呼ぶ。`recovery --list` と、知らない操作の案内は、この表から作る。
_RECOVERY_OPS=(
  'start' 'tools' 'refs'
  'input prod' 'input new' 'input age' 'input prod-key'
  'stopped' 'auth-stopped' 'backup' 'cd stopped' 'cd running'
  'backups' 'base' 'source' 'deletions' 'vault copy' 'vault new-key'
  'restore new' 'restore local' 'align' 'sql prod' 'sql local' 'sql base' 'writeback'
  'abort-new' 'resync prod' 'resync new' 'pre-resume prod' 'pre-resume new' 'resumed'
  'cleanup'
)

# recovery <操作> [引数...]: 操作の入口。
recovery() {
  # 操作の中だけで pipefail を使い、呼び出し元のシェルの設定は戻す。
  local -
  set +e +u +x +v
  set -o pipefail
  # 操作の中から呼ばれた場合は、外側の入力をそのまま使う。
  if [[ -n ${_recovery_in-} ]]; then
    _recovery_dispatch "$@"
    return
  fi
  # 子プロセスが端末の入力(まとめて貼った値)を読まないように、端末は別の番号で持ち、操作の標準入力は空にする。
  local _recovery_in status
  exec {_recovery_in}<&0
  _recovery_dispatch "$@" </dev/null
  status=$?
  exec {_recovery_in}<&-
  return "$status"
}

_recovery_dispatch() {
  local entry operation=''
  if [[ ${1-} == --list ]]; then
    printf '%s\n' "${_RECOVERY_OPS[@]}"
    return 0
  fi
  for entry in "${_RECOVERY_OPS[@]}"; do
    if [[ $entry == "${1-}" || $entry == "${1-} ${2-}" ]]; then
      operation=$1
      break
    fi
  done
  if [[ -z $operation ]]; then
    printf '使える操作:\n'
    printf '  recovery %s\n' "${_RECOVERY_OPS[@]}"
    printf 'NG 知らない操作です: %s\n' "$*"
    return 1
  fi
  shift
  _recovery_done='' _recovery_reason=''
  if "_recovery_op_${operation//-/_}" "$@"; then
    printf 'OK %s\n' "$_recovery_done"
  else
    printf 'NG %s\n' "${_recovery_reason:-失敗しました}"
    return 1
  fi
}

# 操作と部品は、成功なら _recovery_done に内容を入れて0を返し、失敗なら _recovery_fail で理由を入れて1を返す。
_recovery_fail() {
  _recovery_reason=$*
  return 1
}

_recovery_say() {
  printf '%s\n' "$*"
}

# ---- 状態 ----

_recovery_now() { # 今の時刻(UTC。ナノ秒まで)。同じ秒の中の前後を区別する。
  date -u +%Y-%m-%dT%H:%M:%S.%NZ
}

# _recovery_after <時刻> <基準>: 時刻が基準より後か。基準が空なら後とする。
# GitHubの時刻(秒まで)と比べる時、同じ秒は「後」になる(文字の並びで、秒の後ろの Z が . より後)。
_recovery_after() {
  local LC_ALL=C
  [[ -n $1 && (-z $2 || $1 > $2) ]]
}

_recovery_workdir() { # 作業ディレクトリを用意する(無ければ作る)。
  if [[ ! -d $_RECOVERY_WORK ]]; then
    mkdir -m 700 "$_RECOVERY_WORK" && printf 'STARTED_AT=%s\n' "$(_recovery_now)" >"$_RECOVERY_WORK/state" ||
      _recovery_fail "作業ディレクトリを作れません: $_RECOVERY_WORK"
  fi
}

# _recovery_state_get <キー>: 値を出す。無ければ空。ファイルは実行せず、行を読むだけにする。
_recovery_state_get() {
  local line value=''
  if [[ -f $_RECOVERY_WORK/state ]]; then
    while IFS= read -r line; do
      if [[ $line == "$1="* ]]; then value=${line#*=}; fi
    done <"$_RECOVERY_WORK/state"
  fi
  printf '%s' "$value"
}

# _recovery_state_set <キー> <値>: 値を記録する。値が空ならキーを外す。
_recovery_state_set() {
  local key=$1 value=$2 line kept=''
  _recovery_workdir || return 1
  [[ $value != *$'\n'* ]] || return 1
  while IFS= read -r line; do
    [[ $line == "$key="* ]] || kept+=$line$'\n'
  done <"$_RECOVERY_WORK/state"
  if [[ -n $value ]]; then kept+="$key=$value"$'\n'; fi
  printf '%s' "$kept" >"$_RECOVERY_WORK/state.tmp" && mv "$_RECOVERY_WORK/state.tmp" "$_RECOVERY_WORK/state"
}

_recovery_config_ref() { # <production|preview> [config.tomlのパス]
  python3 "$_RECOVERY_SCRIPTS/project-ref.py" "$@"
}

# 本番のID。状態にあればそれを使い、無ければ config.toml から読んで記録する。
# 切り替えと戻しは、CDの判定に合格した後に状態を更新する。
_recovery_prod_ref() {
  local ref
  ref=$(_recovery_state_get PROD_REF)
  if [[ -z $ref ]]; then
    ref=$(_recovery_config_ref production) && _recovery_state_set PROD_REF "$ref" ||
      { _recovery_fail "本番のIDを supabase/config.toml から読めません"; return 1; }
  fi
  _recovery_ref=$ref
}

# 土台(書き戻し先)のID。新しいプロジェクトを使っていればそれ、でなければ本番。使うのをやめた新しいプロジェクト(abort-new)は数えない。
_recovery_base_ref() {
  local new
  new=$(_recovery_state_get NEW_REF)
  if [[ -n $new && $new != "$(_recovery_state_get NEW_ABORTED)" ]]; then
    _recovery_ref=$new
  else
    _recovery_prod_ref
  fi
}

_recovery_new_ref() { # 新しいプロジェクトのID。
  _recovery_ref=$(_recovery_state_get NEW_REF)
  [[ -n $_recovery_ref ]] || _recovery_fail "新しいプロジェクトの値がありません。recovery input new を実行してください"
}

# ---- 道具 ----

_recovery_tool_age() { age --version >/dev/null 2>&1 && command -v age-keygen >/dev/null; }
_recovery_tool_aws() {
  local line
  line=$(aws --version 2>/dev/null) && [[ $line =~ ^aws-cli/2\.([0-9]+)\.([0-9]+) ]] &&
    ((BASH_REMATCH[1] > 33 || (BASH_REMATCH[1] == 33 && BASH_REMATCH[2] >= 26))) &&
    aws s3api list-objects-v2 --bucket x --generate-cli-skeleton input >/dev/null 2>&1
}
_recovery_tool_jq() { jq --version >/dev/null 2>&1; }
_recovery_tool_curl() { curl --version >/dev/null 2>&1; }
_recovery_tool_psql() {
  local line
  line=$(psql --version 2>/dev/null) && [[ $line =~ \)\ ([0-9]+) ]] && ((BASH_REMATCH[1] >= 17))
}
_recovery_tool_python() { python3 -c 'import sys, tomllib; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; }
_recovery_tool_supabase() {
  local line
  line=$(supabase --version 2>/dev/null) && [[ $(head -n 1 <<<"$line") == 3.1.0 ]]
}
_recovery_tool_docker() { docker info >/dev/null 2>&1; }
_recovery_tool_gh() { gh auth status >/dev/null 2>&1; }

# 道具と、不合格のときに示す条件。
_RECOVERY_TOOLS=(
  'age:age(age-keygenを含む)'
  'aws:AWS CLI(v2の2.33.26以上。入れるには recovery tools --install-aws)'
  'jq:jq'
  'curl:curl'
  'psql:psql(17以上)'
  'python:Python(3.11以上)'
  'supabase:Supabase CLI(3.1.0。クローンのルートで pnpm install)'
  'docker:Docker(起動していること)'
  'gh:gh(gh auth login を済ませること)'
)

# _recovery_tool <道具>...: 操作が使う道具を、使う形で呼んで確かめる。合格は、このシェルの間は確かめ直さない。
_recovery_tool() {
  local tool
  for tool; do
    [[ -n ${_RECOVERY_TOOL_OK[$tool]-} ]] && continue
    if "_recovery_tool_$tool"; then
      _RECOVERY_TOOL_OK[$tool]=1
    else
      _recovery_fail "$tool を使えません。recovery tools で確かめてください"
      return 1
    fi
  done
}

_recovery_tools_report() { # 道具ごとに1行出す。全て合格なら0。
  local entry tool failed=0
  for entry in "${_RECOVERY_TOOLS[@]}"; do
    tool=${entry%%:*}
    unset "_RECOVERY_TOOL_OK[$tool]"
    if _recovery_tool "$tool"; then
      printf '%s: OK\n' "${entry#*:}"
    else
      printf '%s: NG\n' "${entry#*:}"
      failed=1
    fi
  done
  _recovery_reason=''
  return "$failed"
}

# AWS公式の配布物を、SHA-256を照合して $HOME/.local/aws-cli へ入れる。版とハッシュはここだけに持つ。
_RECOVERY_AWS_VERSION=2.43.3
_RECOVERY_AWS_SHA256=9308a3d27aa5f34985ed59ff79bfd29b5378d407eee9d507f86e8f8da5a17919
_recovery_install_aws() (
  [[ $(uname -sm) == 'Linux x86_64' ]] || exit 1
  work=$(mktemp -d) || exit 1
  trap 'rm -rf "$work"' EXIT
  curl -fsS --max-time 600 -o "$work/awscliv2.zip" "https://awscli.amazonaws.com/awscli-exe-linux-x86_64-$_RECOVERY_AWS_VERSION.zip" &&
    [[ $(sha256sum "$work/awscliv2.zip" | cut -d' ' -f1) == "$_RECOVERY_AWS_SHA256" ]] &&
    unzip -q "$work/awscliv2.zip" -d "$work" &&
    "$work/aws/install" -i "$HOME/.local/aws-cli" -b "$HOME/.local/aws-cli/bin" --update >/dev/null
)

_recovery_op_tools() {
  if [[ ${1-} == --install-aws ]]; then
    if ! _recovery_tool_aws; then
      _recovery_install_aws ||
        { _recovery_fail "AWS CLI $_RECOVERY_AWS_VERSION を入れられません(取得、SHA-256の照合、展開のどれかに失敗。Linux x86_64 だけに対応)"; return 1; }
      hash -r
      _recovery_tool_aws || { _recovery_fail "入れたAWS CLIを使えません"; return 1; }
    fi
    _recovery_done="AWS CLI $(aws --version 2>/dev/null | cut -d' ' -f1)"
    return 0
  fi
  [[ $# -eq 0 ]] || { _recovery_fail "使い方: recovery tools [--install-aws]"; return 1; }
  _recovery_tools_report || { _recovery_fail "使えない道具があります(使う操作の前に用意してください)"; return 1; }
  _recovery_done="道具は全て使えます"
}

# ---- 開始、ID、片付け ----

# mainを最新にする。shell.sh か lib/ が変わったら、同じシェルで読み直す(入力した値と状態は残る)。
_recovery_pull_main() {
  local dirty before after
  dirty=$(git -C "$_RECOVERY_ROOT" status --porcelain --untracked-files=no) ||
    { _recovery_fail "git status に失敗しました: $_RECOVERY_ROOT"; return 1; }
  [[ -z $dirty ]] || { _recovery_fail "追跡中のファイルに変更があります。変更を退避してからやり直してください"; return 1; }
  before=$(cat "$_RECOVERY_SCRIPTS/shell.sh" "$_RECOVERY_SCRIPTS"/lib/*.sh | sha256sum)
  git -C "$_RECOVERY_ROOT" switch -q main && git -C "$_RECOVERY_ROOT" pull -q --ff-only ||
    { _recovery_fail "mainを最新にできません(git switch main、git pull --ff-only)"; return 1; }
  after=$(cat "$_RECOVERY_SCRIPTS/shell.sh" "$_RECOVERY_SCRIPTS"/lib/*.sh | sha256sum)
  if [[ $before != "$after" ]]; then
    # shellcheck source=recovery/scripts/shell.sh
    source "$_RECOVERY_SCRIPTS/shell.sh" || { _recovery_fail "更新された shell.sh を読み直せません"; return 1; }
    _recovery_say "復旧用のシェルが更新されたため、読み直しました"
    _recovery_reloaded=1
  fi
}

# 状態のキーと、開始の表示に使う名前。
_RECOVERY_STATE_LABELS=(
  'PROD_REF:本番' 'NEW_REF:新しいプロジェクト' 'OLD_PROD_REF:旧本番' 'NEW_ABORTED:使うのをやめた新しいプロジェクト'
  'STOPPED_AT:停止の始まり' 'STOP_REF:停止を記録したプロジェクト' 'KEY_SHA256:稼働を確かめた公開キー(SHA-256)'
  'AUTH_STOPPED_AT:認証を止めた時刻' 'BACKUP_RUN_ID:保全の実行' 'BACKUP_AT:保全の起動' 'BACKUP_NAME:保全'
  'BASE_NAME:土台' 'SOURCE_NAME:修復の元' 'VAULT_DONE:Vaultの登録' 'RESTORED_NEW:新しいプロジェクトへの復元'
  'LOCAL_DB:一時DB' 'RESTORED_LOCAL:一時DBへの復元' 'ALIGNED:版合わせ'
  'CD_DISPATCHED:起動したCDのコミット' 'CD_RUN_ID:起動したCDの実行'
  'RESYNC_NEW:新しいプロジェクトの再同期' 'RESYNC_PROD:本番の再同期' 'GOOGLE_URL:Googleに足すURL'
  'PREVIOUS_NEW_REF:作り直す前の新しいプロジェクト'
)

_recovery_op_start() {
  local entry value
  _recovery_reloaded=''
  _recovery_pull_main || return 1
  if [[ -n $_recovery_reloaded ]]; then
    # 残りは、読み直した新しい定義で行う。
    _recovery_op_start
    return
  fi
  git -C "$_RECOVERY_ROOT" --no-pager log --oneline -1
  _recovery_tools_report
  if [[ -d $_RECOVERY_WORK ]]; then
    _recovery_say "作業ディレクトリがあります。前の作業を再開します(別の障害の残りなら recovery cleanup の後に recovery start)"
    _recovery_say "  開始: $(_recovery_state_get STARTED_AT)"
    for entry in "${_RECOVERY_STATE_LABELS[@]}"; do
      value=$(_recovery_state_get "${entry%%:*}")
      [[ -z $value ]] || _recovery_say "  ${entry#*:}: $value"
    done
  fi
  _recovery_workdir && _recovery_prod_ref || return 1
  _recovery_done="開始しました(本番 $_recovery_ref)"
}

_recovery_op_refs() {
  local preview value
  _recovery_prod_ref || return 1
  preview=$(_recovery_config_ref preview) || { _recovery_fail "プレビューのIDを supabase/config.toml から読めません"; return 1; }
  _recovery_say "本番: $_recovery_ref"
  _recovery_say "プレビュー: $preview"
  value=$(_recovery_state_get NEW_REF)
  _recovery_say "新しいプロジェクト: ${value:-(なし)}"
  value=$(_recovery_state_get OLD_PROD_REF)
  _recovery_say "旧本番: ${value:-(なし)}"
  _recovery_done="IDを表示しました"
}

_recovery_op_cleanup() {
  local dirty ref
  if [[ -n $(_recovery_state_get LOCAL_DB) ]]; then
    _recovery_local_db_remove || return 1
  fi
  if [[ -d $_RECOVERY_WORK ]]; then
    rm -rf "${_RECOVERY_WORK:?}" || { _recovery_fail "作業ディレクトリを消せません: $_RECOVERY_WORK"; return 1; }
    # 告知と切り替えのPRに使った一時のworktreeの登録を外す(ディレクトリは上で消えている)。
    git -C "$_RECOVERY_ROOT" worktree prune
  fi
  for ref in "${!_RECOVERY_KEY[@]}" "${!_RECOVERY_DB[@]}" "${!_RECOVERY_PW[@]}" "${!_RECOVERY_DB_OK[@]}"; do
    unset "_RECOVERY_KEY[$ref]" "_RECOVERY_DB[$ref]" "_RECOVERY_PW[$ref]" "_RECOVERY_DB_OK[$ref]"
  done
  _RECOVERY_R2_ENDPOINT='' _RECOVERY_R2_ID='' _RECOVERY_R2_SECRET='' _RECOVERY_R2_OK='' _RECOVERY_AGE=''
  _RECOVERY_WORKER='' _RECOVERY_VAULT_ENDPOINT='' _RECOVERY_VAULT_KEY=''
  dirty=$(git -C "$_RECOVERY_ROOT" status --porcelain --untracked-files=no)
  [[ -z $dirty ]] || { _recovery_fail "作業データと値は消しましたが、追跡中のファイルに変更が残っています"; return 1; }
  _recovery_done="作業ディレクトリと値を消しました"
}

# ---- 入力 ----

# _recovery_trim: _recovery_value の前後の空白(半角、タブ、復帰、NBSP、全角)と、貼り付けの制御列を除く。
_recovery_trim() {
  local value=$_recovery_value previous blank
  value=${value//$'\e[200~'/}
  value=${value//$'\e[201~'/}
  while [[ $value != "${previous-}" ]]; do
    previous=$value
    for blank in ' ' $'\t' $'\r' $'\xc2\xa0' $'\xe3\x80\x80'; do
      value=${value#"$blank"}
      value=${value%"$blank"}
    done
  done
  _recovery_value=$value
}

# 入力の検査。_recovery_value を確かめ、受け付けられなければ理由の種類だけを _recovery_reason に入れる(値は出さない)。
_recovery_check_nonempty() {
  [[ -n $_recovery_value ]] || _recovery_fail "空です"
}
_recovery_check_token() {
  [[ -n $_recovery_value && $_recovery_value != *[[:space:]]* ]] || _recovery_fail "空か、空白を含みます"
}
_recovery_check_publishable() {
  [[ $_recovery_value =~ ^sb_publishable_[A-Za-z0-9_-]+$ ]] || _recovery_fail "sb_publishable_ で始まる公開キーの形ではありません"
}
_recovery_check_worker() {
  [[ $_recovery_value =~ ^https://[a-zA-Z0-9.-]+(/[a-zA-Z0-9_./-]*)?$ ]] || _recovery_fail "https:// で始まるURLの形ではありません"
}
_recovery_check_age() {
  [[ $_recovery_value == AGE-SECRET-KEY-1* ]] && age-keygen -y <(printf '%s\n' "$_recovery_value") >/dev/null 2>&1 ||
    _recovery_fail "ageの秘密鍵として読めません"
}
# _recovery_check_db_url <期待するID。空なら、本番とプレビュー以外のIDを受け付ける>
# 受け付けるのは、Session pooler(5432)の接続文字列で、パスワードが無いか伏せ字のままのものだけ。
# 受け付けたら、パスワードの部分を除き sslmode=require を付けた形にし、IDを _recovery_url_ref に入れる。
_recovery_check_db_url() {
  local expected=$1 ref password host port
  [[ $_recovery_value =~ ^postgres(ql)?://postgres\.([a-z]{20})(:([^@]*))?@([^:/@]+):([0-9]+)/postgres(\?sslmode=require)?$ ]] ||
    { _recovery_fail "Session poolerの接続文字列の形ではありません(ユーザー名が postgres.<ID>)"; return 1; }
  ref=${BASH_REMATCH[2]} password=${BASH_REMATCH[4]} host=${BASH_REMATCH[5]} port=${BASH_REMATCH[6]}
  [[ -z $password || $password =~ ^\[[A-Z0-9\ _-]+\]$ ]] ||
    { _recovery_fail "実際のパスワードが入っています。画面の伏せ字のまま貼ってください"; return 1; }
  [[ $host =~ ^([a-z0-9-]+\.)+pooler\.supabase\.com$ && $port == 5432 ]] ||
    { _recovery_fail "Session pooler(pooler.supabase.com のポート5432)ではありません"; return 1; }
  if [[ -n $expected ]]; then
    [[ $ref == "$expected" ]] || { _recovery_fail "IDが対象のプロジェクトと違います"; return 1; }
  else
    [[ $ref != "$(_recovery_state_get PROD_REF)" && $ref != "$(_recovery_state_get OLD_PROD_REF)" ]] ||
      { _recovery_fail "本番のIDです。新しいプロジェクトの接続文字列を貼ってください"; return 1; }
    [[ $ref != "$(_recovery_config_ref preview)" ]] ||
      { _recovery_fail "プレビューのIDです。新しいプロジェクトの接続文字列を貼ってください"; return 1; }
  fi
  _recovery_url_ref=$ref
  _recovery_value="postgresql://postgres.$ref@$host:5432/postgres?sslmode=require"
}

# _recovery_ask <入れる変数> <問い> <visible|hidden|raw> <検査> [検査の引数...]
# visible: 整えた値を表示する。hidden: 表示しない。raw: 表示せず、前後の空白も除かない(DBのパスワード)。
# 受け付けられない値は、理由の種類だけを示して、この値だけ尋ね直す。
_recovery_ask() {
  local name=$1 label=$2 kind=$3 check=$4
  shift 4
  while :; do
    printf '%s: ' "$label"
    IFS= read -r -u "$_recovery_in" _recovery_value || { printf '\n'; _recovery_fail "入力を中断しました"; return 1; }
    [[ $kind == raw ]] || _recovery_trim
    if [[ $kind == visible ]]; then printf '%s\n' "$_recovery_value"; else printf '\n'; fi
    if "$check" "$@"; then
      printf -v "$name" '%s' "$_recovery_value"
      _recovery_value='' _recovery_reason=''
      return 0
    fi
    printf '  受け付けられません(%s)。この値だけ入れ直してください\n' "$_recovery_reason"
  done
}

# _recovery_quiet_input <関数> [引数...]: 入力の間、端末の表示を止める(まとめて貼った値が、問いの合間に表示されないように)。
_recovery_quiet_input() {
  local saved='' interrupt status
  if [[ -t $_recovery_in ]] && saved=$(stty -g <&"$_recovery_in" 2>/dev/null); then
    interrupt=$(trap -p INT)
    # Ctrl-Cだけでは入力は終わらない(Ctrl-DかEnterで抜ける)。Ctrl-Cでシェルへ戻らないようにして、下で端末の表示を必ず戻す。
    trap : INT
    stty -echo <&"$_recovery_in"
  fi
  "$@"
  status=$?
  if [[ -n $saved ]]; then
    stty "$saved" <&"$_recovery_in"
    trap - INT
    eval "$interrupt"
  fi
  return "$status"
}

# _recovery_psql <ID|local> <read|write> [psqlの引数...]: 接続先を引数で、パスワードを環境変数で、その呼び出しの間だけ渡す。
# read は、最初に読み取り専用にする。エラーの詳細(行の内容を含み得るDETAILとCONTEXT)は出さない。
_recovery_psql() {
  local target=$1 access=$2 url password
  shift 2
  if [[ $target == local ]]; then
    url=$_RECOVERY_LOCAL_URL password=postgres
  else
    url=${_RECOVERY_DB[$target]-} password=${_RECOVERY_PW[$target]-}
  fi
  [[ -n $url ]] || return 1
  local -a first=()
  if [[ $access == read ]]; then first=(-c 'set default_transaction_read_only = on'); fi
  PGPASSWORD=$password PGCONNECT_TIMEOUT=15 psql "$url" -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=terse "${first[@]}" "$@"
}

# _recovery_project_values <prod|new|old|previous> [verify]: 足りない値だけを尋ね、接続を確かめる。対象のIDを _recovery_ref に入れる。
# old は、切り替えの前の本番(最初の旧本番)。previous は、作り直す前の新しいプロジェクト(Vaultの写し元。公開キーは尋ねない)。
# new に verify を付けると(input new)、値を持っていても3つの値を尋ねる(前のプロジェクトが残っている間に、作り直したIDを受けるため)。
# verify を付けると、確かめ済みでも接続を確かめ直す(input の操作)。保持している値で接続できなければ、値を尋ね直す。
_recovery_project_values() {
  _recovery_tool psql || return 1
  _recovery_quiet_input _recovery_project_values_ask "$@"
}

_recovery_project_values_ask() {
  local role=$1 verify=${2-} ref name entered='' output key='' url='' previous again=''
  # 本番のIDを先に決める(新しいプロジェクトの接続文字列が本番のIDでないことを確かめるため)。
  _recovery_prod_ref || return 1
  case $role in
    prod) ref=$_recovery_ref name=本番 ;;
    old) ref=$(_recovery_state_get OLD_PROD_REF) name=旧本番 ;;
    new) ref=$(_recovery_state_get NEW_REF) name=新しいプロジェクト again=$verify ;;
    previous) ref=$(_recovery_state_get PREVIOUS_NEW_REF) name=前の新しいプロジェクト ;;
  esac
  [[ $role == new || -n $ref ]] || { _recovery_fail "${name}のIDの記録がありません"; return 1; }
  [[ -z $verify || -z $ref ]] || unset "_RECOVERY_DB_OK[$ref]"
  while :; do
    if [[ $role == new && (-z $ref || -z ${_RECOVERY_DB[$ref]-} || -n $again) ]]; then
      # IDは接続文字列から決まるため、3つの値をまとめて尋ねる。
      previous=$ref again=''
      _recovery_ask key "${name}の公開キー(Publishable key)" visible _recovery_check_publishable &&
        _recovery_ask url "${name}の接続文字列(Session pooler。画面の伏せ字のまま)" hidden _recovery_check_db_url '' || return 1
      ref=$_recovery_url_ref
      _RECOVERY_KEY[$ref]=$key _RECOVERY_DB[$ref]=$url
      unset "_RECOVERY_PW[$ref]" "_RECOVERY_DB_OK[$ref]"
      _recovery_say "  接続先: ${url#*//}"
      if [[ -n $previous && $previous != "$ref" ]]; then
        _recovery_say "  新しいプロジェクトを作り直したものとして受け付けました(前のID: $previous)。前のプロジェクトの完了の記録は使いません"
        # 前のIDを残す(Vaultの写し元)。前のプロジェクトの値は、このシェルが持ったままにする。
        # 中止で使うのをやめたプロジェクトは削除済みのため、写し元にしない(旧本番から写す)。
        if [[ $previous == "$(_recovery_state_get NEW_ABORTED)" ]]; then previous=''; fi
        _recovery_state_set PREVIOUS_NEW_REF "$previous" || return 1
      fi
      # 受け付けたプロジェクトを使う(中止の記録を外す。同じプロジェクトで続ける時に、土台の対象が本番のままにならない)。
      _recovery_state_set NEW_REF "$ref" && _recovery_state_set NEW_ABORTED '' || return 1
      entered=1
    fi
    if [[ $role != previous && -z ${_RECOVERY_KEY[$ref]-} ]]; then
      _recovery_ask "_RECOVERY_KEY[$ref]" "${name}の公開キー(Publishable key)" visible _recovery_check_publishable || return 1
    fi
    if [[ -z ${_RECOVERY_DB[$ref]-} ]]; then
      _recovery_ask "_RECOVERY_DB[$ref]" "${name}の接続文字列(Session pooler。画面の伏せ字のまま)" hidden _recovery_check_db_url "$ref" || return 1
      _recovery_say "  接続先: ${_RECOVERY_DB[$ref]#*//}"
      unset "_RECOVERY_DB_OK[$ref]"
      entered=1
    fi
    if [[ -z ${_RECOVERY_PW[$ref]-} ]]; then
      _recovery_ask "_RECOVERY_PW[$ref]" "${name}のDBのパスワード" raw _recovery_check_nonempty || return 1
      unset "_RECOVERY_DB_OK[$ref]"
      entered=1
    fi
    _recovery_ref=$ref
    [[ -z ${_RECOVERY_DB_OK[$ref]-} ]] || return 0
    if output=$(_recovery_psql "$ref" read -c 'select 1' 2>&1); then
      _RECOVERY_DB_OK[$ref]=1
      return 0
    fi
    unset "_RECOVERY_PW[$ref]"
    if [[ $output == *'password authentication failed'* ]]; then
      _recovery_say "  DBのパスワードが違います。パスワードだけ入れ直してください"
    elif [[ -z $entered ]]; then
      _recovery_say "  保持している値で${name}のDBに接続できません。値を入れ直してください"
      unset "_RECOVERY_DB[$ref]"
    else
      unset "_RECOVERY_DB[$ref]"
      _recovery_fail "${name}のDBに接続できません: $(head -n 1 <<<"$output")"
      return 1
    fi
    entered=1
  done
}

_recovery_r2_values() { # R2の読み取りの値。足りない値だけを尋ね、一覧の取得まで確かめる。
  _recovery_tool aws || return 1
  if [[ -z $_RECOVERY_R2_ENDPOINT ]]; then
    _recovery_tool gh || return 1
    _RECOVERY_R2_ENDPOINT=$(_recovery_gh variable get BACKUP_R2_ENDPOINT) && [[ $_RECOVERY_R2_ENDPOINT =~ ^https://[a-zA-Z0-9.-]+$ ]] ||
      { _RECOVERY_R2_ENDPOINT=''; _recovery_fail "R2の接続先(GitHubの変数 BACKUP_R2_ENDPOINT)を読めません"; return 1; }
  fi
  [[ -n $_RECOVERY_R2_ID ]] || _recovery_quiet_input _recovery_ask _RECOVERY_R2_ID 'R2のアクセスキーID' hidden _recovery_check_token || return 1
  [[ -n $_RECOVERY_R2_SECRET ]] ||
    _recovery_quiet_input _recovery_ask _RECOVERY_R2_SECRET 'R2のシークレットアクセスキー' hidden _recovery_check_token || return 1
  [[ -z $_RECOVERY_R2_OK ]] || return 0
  if _recovery_r2_list backups/ >/dev/null; then
    _RECOVERY_R2_OK=1
  else
    _RECOVERY_R2_ID='' _RECOVERY_R2_SECRET=''
    _recovery_fail "R2の一覧を取得できません。トークンの値と権限を確かめて、入れ直してください"
  fi
}

_recovery_age_value() {
  _recovery_tool age || return 1
  [[ -n $_RECOVERY_AGE ]] || _recovery_quiet_input _recovery_ask _RECOVERY_AGE 'ageの秘密鍵(AGE-SECRET-KEY-1…)' hidden _recovery_check_age
}

_recovery_worker_value() {
  [[ -n $_RECOVERY_WORKER ]] ||
    _recovery_quiet_input _recovery_ask _RECOVERY_WORKER 'WorkerのURL(https://… 末尾にパスを付けない)' visible _recovery_check_worker
}

_recovery_op_input() {
  local count
  case ${1-} in
    prod)
      _recovery_project_values prod verify || return 1
      _recovery_done="本番($_recovery_ref)の値を受け付け、DBへの接続を確かめました"
      ;;
    new)
      _recovery_project_values new verify || return 1
      if [[ $(_recovery_state_get RESTORED_NEW) != "$_recovery_ref" ]]; then
        count=$(_recovery_psql "$_recovery_ref" read -c 'select count(*) from auth.users') && [[ $count == 0 ]] ||
          { _recovery_fail "新しいプロジェクト($_recovery_ref)に利用者が居ます。空のプロジェクトか、対象を確かめてください"; return 1; }
      fi
      _recovery_done="新しいプロジェクト($_recovery_ref)の値を受け付け、DBへの接続を確かめました"
      ;;
    prod-key)
      _recovery_prod_ref || return 1
      unset "_RECOVERY_KEY[$_recovery_ref]"
      _recovery_quiet_input _recovery_ask "_RECOVERY_KEY[$_recovery_ref]" '本番の公開キー(Publishable key)' visible _recovery_check_publishable ||
        return 1
      _recovery_done="本番($_recovery_ref)の公開キーを受け付けました"
      ;;
    age)
      _recovery_r2_values && _recovery_age_value && _recovery_verify_latest_backup || return 1
      _recovery_done="ageの鍵を受け付け、最新のバックアップ($_recovery_name)の取得、復号、展開を確かめました"
      ;;
  esac
}

# ---- 停止と再開の確かめ ----

# _recovery_check <ID> <check-recovery.shの引数...>: 確認のスクリプトを呼び、出力を _recovery_check_output に入れる。
_recovery_check() {
  local ref=$1
  shift
  _recovery_check_output=$(TARGET_URL=${_RECOVERY_DB[$ref]-} PGPASSWORD=${_RECOVERY_PW[$ref]-} SUPABASE_URL=https://$ref.supabase.co \
    SUPABASE_ANON_KEY=${_RECOVERY_KEY[$ref]-} "$_RECOVERY_SCRIPTS/check-recovery.sh" "$@")
}

# _recovery_check_line <項目の先頭>: その項目の行(判定、項目、理由)を出す。
_recovery_check_line() {
  local line
  while IFS= read -r line; do
    if [[ $line == *$'\t'"$1"* ]]; then printf '%s\n' "$line"; fi
  done <<<"$_recovery_check_output"
}

_recovery_api_screen() { # <ID>
  printf 'Supabase > プロジェクト(ID %s) > Integrations > Data API > Overview の「Enable Data API」' "$1"
}

_recovery_key_sha() { # <ID>
  printf '%s' "${_RECOVERY_KEY[$1]-}" | sha256sum | cut -d' ' -f1
}

# _recovery_stop_recorded <ID>: そのプロジェクトの停止の記録があるか。
_recovery_stop_recorded() {
  [[ -n $(_recovery_state_get STOPPED_AT) && $(_recovery_state_get STOP_REF) == "$1" ]]
}

_recovery_record_stop() { # <ID>: 停止の記録が無い時だけ、停止の始まりを記録する。
  _recovery_stop_recorded "$1" && return 0
  if [[ $(_recovery_state_get STOP_REF) != "$1" ]]; then
    # 別のプロジェクトの記録は引き継がない。
    _recovery_state_set AUTH_STOPPED_AT '' && _recovery_state_set KEY_SHA256 '' || return 1
  fi
  _recovery_state_set STOPPED_AT "$(_recovery_now)" && _recovery_state_set STOP_REF "$1"
}

# _recovery_stopped <ID>: Data APIが止まっていることを確かめ、停止の記録を更新する。
#   合格: 記録が無ければ停止の始まりを記録する。認証の入口が稼働していれば、その公開キーを記録する。
#   不合格(稼働の応答): 記録を外す。
#   公開キーの拒否で判定できない: 画面の確かめ(yes)を求め、yesなら記録が無い時だけ記録する。
#   それ以外の判定できない: 記録を変えない。
_recovery_stopped() {
  local ref=$1 data auth answer
  _recovery_tool curl jq psql || return 1
  _recovery_check "$ref" stopped --auth
  data=$(_recovery_check_line 'Data API ')
  auth=$(_recovery_check_line '認証の入口')
  [[ -z $data ]] || _recovery_say "$data"
  if [[ $(grep -c $'^合格\t' <<<"$data") == 2 ]]; then
    _recovery_record_stop "$ref" || return 1
    if [[ $auth == $'不合格\t'*'HTTP 200'* ]]; then
      _recovery_state_set KEY_SHA256 "$(_recovery_key_sha "$ref")" || return 1
      _recovery_say "認証の入口は稼働しています(この公開キーで確かめたことを記録しました)"
    fi
    _recovery_done="Data APIは止まっています($ref)"
  elif grep -q $'^不合格\t' <<<"$data"; then
    if _recovery_stop_recorded "$ref"; then _recovery_state_set STOPPED_AT ''; fi
    _recovery_fail "Data APIが止まっていません。直ちに画面でオフにして Save を押してください: $(_recovery_api_screen "$ref")"
  elif [[ $(grep -c $'^判定できない\t.*公開キー' <<<"$data") == 2 ]]; then
    _recovery_say "公開キーが拒否されているため、応答では判定できません。画面で確かめてください: $(_recovery_api_screen "$ref")"
    printf 'Data APIが無効と表示されていますか(yes と入力): '
    IFS= read -r -u "$_recovery_in" answer || answer=''
    if [[ $answer == yes ]]; then
      _recovery_record_stop "$ref" || return 1
      _recovery_done="Data APIが無効であることを画面で確かめました($ref)"
    else
      _recovery_fail "Data APIの停止を確かめられていません。画面で確かめてください: $(_recovery_api_screen "$ref")"
    fi
  else
    _recovery_fail "Data APIの停止を判定できません(上の理由を確かめてください)"
  fi
}

_recovery_op_stopped() {
  _recovery_project_values prod && _recovery_stopped "$_recovery_ref"
}

_recovery_op_auth_stopped() {
  local ref auth
  _recovery_project_values prod && _recovery_tool curl jq psql || return 1
  ref=$_recovery_ref
  if [[ -z $(_recovery_state_get KEY_SHA256) || $(_recovery_state_get KEY_SHA256) != "$(_recovery_key_sha "$ref")" ]]; then
    # 前提が無いため、止まったとは判定しない。公開キーが拒否されていれば、止めた可能性のある時刻として記録だけを行う
    # (画面の確かめで止めたとして進む時に、この後の保全が、止める前の取得を使い回さないようにする)。
    _recovery_check "$ref" stopped --auth
    if [[ $(_recovery_check_line '認証の入口') == $'判定できない\t'*'公開キーが拒否されています'* && -z $(_recovery_state_get AUTH_STOPPED_AT) ]]; then
      _recovery_state_set AUTH_STOPPED_AT "$(_recovery_now)" || return 1
    fi
    _recovery_fail "この公開キーで認証の入口の稼働を確かめた記録がありません。画面で Publishable key の一覧が空であることを確かめてください"
    return 1
  fi
  CHECK_AUTH_KEY_VERIFIED=1 _recovery_check "$ref" stopped --auth
  auth=$(_recovery_check_line '認証の入口')
  [[ -z $auth ]] || _recovery_say "$auth"
  [[ $auth == $'合格\t'* ]] ||
    { _recovery_fail "公開キーの拒否を確かめられません。画面で Publishable key の一覧が空であることを確かめてください"; return 1; }
  _recovery_state_set AUTH_STOPPED_AT "$(_recovery_now)" || return 1
  _recovery_done="認証の入口は止まっています(公開キーが拒否されます)"
}

_recovery_op_resumed() {
  local ref status
  _recovery_project_values prod && _recovery_tool curl jq || return 1
  ref=$_recovery_ref
  # この操作は、Data APIをオンにした後に呼ぶ。合否によらず、停止と、認証を止めた時刻の記録を外す(この後の保全は取り直す)。
  _recovery_state_set STOPPED_AT '' && _recovery_state_set AUTH_STOPPED_AT '' || return 1
  _recovery_check "$ref" resumed
  status=$?
  if [[ $status != 0 && $_recovery_check_output != *公開キー* ]]; then
    _recovery_say "$_recovery_check_output"
    _recovery_say "反映待ちに備え、60秒後に1回だけやり直します"
    sleep 60
    _recovery_check "$ref" resumed
    status=$?
  fi
  _recovery_say "$_recovery_check_output"
  if [[ $status == 0 ]]; then
    _recovery_done="再開の応答は合格です($ref)"
  elif [[ $_recovery_check_output == *公開キー* ]]; then
    _recovery_fail "公開キーが拒否されています。キーを作り直してください(recovery/procedures/05_resume.md の4-3。作った後に recovery input prod-key)"
  else
    _recovery_fail "再開の応答が合格ではありません"
  fi
}

_recovery_op_pre_resume() {
  local role=$1 ref mode=--old counts problems key_rejected=$'^判定できない\tData APIの状態.*公開キー'
  _recovery_project_values "$role" && _recovery_worker_value && _recovery_tool curl jq psql || return 1
  ref=$_recovery_ref
  # 本番(止めたまま)で公開キーを削除している間は、Data APIの項目を応答で判定できない。この項目だけは画面の確かめに回す。
  if [[ $role == new ]]; then mode=--new key_rejected='^$'; fi
  _recovery_deletions_compare || return 1
  _recovery_check "$ref" pre-resume "$mode" "$_RECOVERY_WORK/deletions.txt" --endpoint "$_RECOVERY_WORKER"
  _recovery_say "$_recovery_check_output"
  [[ $_recovery_check_output == *'結果: '* ]] || { _recovery_fail "再開の前の確認を実行できません"; return 1; }
  problems=$(grep -E $'^(不合格|判定できない)\t' <<<"$_recovery_check_output" | grep -Evc "$key_rejected")
  [[ $problems == 0 ]] || { _recovery_fail "再開の前の確認が合格ではありません"; return 1; }
  if [[ $role == new ]]; then
    counts=$(_recovery_psql "$ref" read -c 'select count(*) from auth.sessions' -c 'select count(*) from public.sync_generation') &&
      [[ $counts == $'0\n1' ]] ||
      { _recovery_fail "セッションが残っているか、同期世代が1件ではありません(recovery resync new を確かめてください)"; return 1; }
  fi
  if grep -Eq "$key_rejected" <<<"$_recovery_check_output"; then
    _recovery_done="Data API以外の項目は合格です。公開キーを削除している間は、Data APIを画面で確かめてください: $(_recovery_api_screen "$ref")"
  else
    _recovery_done="再開の前の確認は合格です($ref)"
  fi
}

# shellcheck source=recovery/scripts/lib/github.sh
source "$_RECOVERY_SCRIPTS/lib/github.sh"
# shellcheck source=recovery/scripts/lib/data.sh
source "$_RECOVERY_SCRIPTS/lib/data.sh"
