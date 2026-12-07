# shellcheck shell=bash
# 復旧用のシェルのGitHubの操作(recovery/scripts/shell.sh が読む)。
# 実行の待ち、保全、CDの起動と記録の判定(切り替えと戻しの照合と状態の更新を含む)、中止の記録。PRは作らない(運営者が画面で作る)。

_RECOVERY_CD_PATHS=(supabase/migrations supabase/config.toml supabase/templates)

_recovery_gh() { # ghは、クローンのリポジトリを対象にする。
  (cd "$_RECOVERY_ROOT" && gh "$@")
}

_recovery_fetch_main() {
  git -C "$_RECOVERY_ROOT" fetch -q origin main || _recovery_fail "origin の main を取得できません"
}

# _recovery_run_wait <実行のID>: 終了を待ち、結論を _recovery_conclusion に入れる。
_recovery_run_wait() {
  local view
  _recovery_say "実行 $1 の終了を待っています"
  _recovery_gh run watch "$1" --interval 10 >/dev/null 2>&1
  view=$(_recovery_gh run view "$1" --json status,conclusion) && [[ $(jq -r .status <<<"$view") == completed ]] ||
    { _recovery_fail "実行 $1 の終了を確かめられません。同じ操作をやり直してください(起動し直しません)"; return 1; }
  _recovery_conclusion=$(jq -r .conclusion <<<"$view")
}

# _recovery_dispatch_run <ワークフロー> [状態のキー] [値]: mainを明示して1回起動し、できた実行のIDを _recovery_run_id に入れる。
# キーを渡すと、起動が成功した直後(実行を一覧で探す前)に記録する。起動の前の失敗では記録しない。
_recovery_dispatch_run() {
  local workflow=$1 runs before id attempt
  runs=$(_recovery_gh run list --workflow "$workflow" --event workflow_dispatch --limit 1 --json databaseId) ||
    { _recovery_fail "実行の一覧を取得できません"; return 1; }
  before=$(jq -r '.[0].databaseId // 0' <<<"$runs")
  _recovery_gh workflow run "$workflow" --ref main || { _recovery_fail "$workflow を起動できません"; return 1; }
  [[ -z ${2-} ]] || _recovery_state_set "$2" "$3" || return 1
  for ((attempt = 0; attempt < 30; attempt++)); do
    sleep 5
    runs=$(_recovery_gh run list --workflow "$workflow" --event workflow_dispatch --limit 1 --json databaseId) || continue
    id=$(jq -r '.[0].databaseId // 0' <<<"$runs")
    if ((id > before)); then
      _recovery_run_id=$id
      return 0
    fi
  done
  _recovery_fail "起動した $workflow の実行が見つかりません。GitHubのActionsで確かめてください"
}

# ---- 保全 ----

# _recovery_backup_fresh <取得の起動の時刻>: 停止の始まりと、認証を止めた時刻の両方より後か。停止の記録が無ければ満たさない。
_recovery_backup_fresh() {
  local stopped
  stopped=$(_recovery_state_get STOPPED_AT)
  [[ -n $stopped ]] && _recovery_after "$1" "$stopped" && _recovery_after "$1" "$(_recovery_state_get AUTH_STOPPED_AT)"
}

# 土台の名前を _recovery_name に入れる。選んだもの(base)か、無ければ条件を満たす保全。
_recovery_base_name() {
  _recovery_name=$(_recovery_state_get BASE_NAME)
  [[ -n $_recovery_name ]] && return 0
  _recovery_name=$(_recovery_state_get BACKUP_NAME)
  [[ -n $_recovery_name ]] && _recovery_backup_fresh "$(_recovery_state_get BACKUP_AT)" ||
    _recovery_fail "土台にするバックアップがありません。旧本番が残る場合は、停止(と認証の入口の停止)の後に recovery backup、消えた場合は recovery base <名前>"
}

_recovery_op_backup() {
  local ref id at name runs candidate created log
  _recovery_tool gh jq && _recovery_prod_ref || return 1
  ref=$_recovery_ref
  _recovery_stop_recorded "$ref" || { _recovery_fail "停止の記録がありません。先に recovery stopped を実行してください"; return 1; }
  id=$(_recovery_state_get BACKUP_RUN_ID) at=$(_recovery_state_get BACKUP_AT) name=$(_recovery_state_get BACKUP_NAME)
  if [[ -n $id ]] && _recovery_backup_fresh "$at"; then
    if [[ -n $name ]]; then
      _recovery_done="保全は取得済みです: backups/$name"
      return 0
    fi
  else
    # 実行中の手動のBackupが条件を満たせば、起動せずにそれを待つ。
    id=''
    runs=$(_recovery_gh run list --workflow backup.yml --event workflow_dispatch --branch main --limit 20 --json databaseId,createdAt,status) ||
      { _recovery_fail "Backupの実行の一覧を取得できません"; return 1; }
    while read -r candidate created; do
      if [[ -n $candidate ]] && _recovery_backup_fresh "$created"; then
        id=$candidate at=$created
        break
      fi
    done < <(jq -r '.[] | select(.status != "completed") | "\(.databaseId) \(.createdAt)"' <<<"$runs")
    if [[ -z $id ]]; then
      at=$(_recovery_now)
      _recovery_dispatch_run backup.yml || return 1
      id=$_recovery_run_id
    fi
    _recovery_state_set BACKUP_NAME '' && _recovery_state_set BACKUP_RUN_ID "$id" && _recovery_state_set BACKUP_AT "$at" || return 1
  fi
  _recovery_run_wait "$id" || return 1
  if [[ $_recovery_conclusion != success ]]; then
    _recovery_state_set BACKUP_RUN_ID ''
    _recovery_state_set BACKUP_AT ''
    _recovery_fail "Backupの実行 $id が成功していません($_recovery_conclusion)。GitHubのActionsで記録を確かめてから、やり直してください"
    return 1
  fi
  log=$(_recovery_gh run view "$id" --log) || { _recovery_fail "Backupの実行 $id の記録を取得できません"; return 1; }
  name=$(grep -oE '保管しました: backups/[0-9]{8}T[0-9]{6}Z-scheduled\.tar\.gz\.age' <<<"$log" | head -n 1)
  name=${name#保管しました: backups/}
  [[ -n $name ]] || { _recovery_fail "Backupの実行 $id の記録に「保管しました:」の行がありません"; return 1; }
  _recovery_state_set BACKUP_NAME "$name" || return 1
  _recovery_done="保全を取得しました: backups/$name"
}

# ---- CD ----

# _recovery_cd_target <mainの先頭のコミット>: 判定の対象のCD(停止の始まりより後に、mainの先頭のコミットで動いた最新の実行)のIDを
# _recovery_run_id に入れる。無ければ空。それより古い実行は見ない。
_recovery_cd_target() {
  local runs
  runs=$(_recovery_gh run list --workflow cd.yml --branch main --limit 30 --json databaseId,headSha,createdAt) ||
    { _recovery_fail "CDの実行の一覧を取得できません"; return 1; }
  _recovery_run_id=$(jq -r --arg head "$1" --arg since "$(_recovery_state_get STOPPED_AT)" \
    '[.[] | select(.headSha == $head and ($since == "" or .createdAt >= $since))] | sort_by(.createdAt, .databaseId) | last | .databaseId // empty' <<<"$runs")
}

# 停止の始まりより後のmainのコミットが、CDの対象(cd.ymlのpaths)に触れているか。停止の記録が無ければ、触れているものとして扱う。
_recovery_cd_expected() {
  local since
  since=$(_recovery_state_get STOPPED_AT)
  [[ -z $since ]] ||
    [[ -n $(git -C "$_RECOVERY_ROOT" log --since="${since%%.*}Z" --format=%H origin/main -- "${_RECOVERY_CD_PATHS[@]}") ]]
}

# _recovery_cd_log <stopped|running> <期待するID> <記録>: CDの記録の文言で、反映先と、Data APIの設定の扱いを判定する。
# 文言は、Supabase CLI 3.1.0 の出力と、cd.yml のLinkの手順の表示に依る。
_recovery_cd_log() {
  local mode=$1 expected=$2 log=$3 refs
  refs=$(grep -oE '本番のプロジェクト: [a-z]{20}' <<<"$log" | sort -u)
  [[ $refs == "本番のプロジェクト: $expected" ]] ||
    { _recovery_fail "CDの反映先が、期待するプロジェクト($expected)ではないか、記録に反映先の行がありません"; return 1; }
  grep -qF 'Loading config override: [remotes.production]' <<<"$log" ||
    { _recovery_fail "CDの記録で、本番の設定の上書き(Loading config override: [remotes.production])を確かめられません"; return 1; }
  if [[ $mode == stopped ]]; then
    grep -qF 'cannot write' <<<"$log" && grep -qF 'the Data API is disabled on the project' <<<"$log" ||
      { _recovery_fail "CDの記録では、Data APIが無効のままではありません。直ちに画面でオフにして Save を押してください: $(_recovery_api_screen "$expected")"; return 1; }
  else
    grep -qF 'Remote API config is up to date.' <<<"$log" || grep -qF 'Would update API service with:' <<<"$log" ||
      { _recovery_fail "CDの記録で、APIの設定の反映を確かめられません(Data APIが無効なら、画面で有効にしてから recovery cd running --dispatch)"; return 1; }
  fi
}

# _recovery_cd <stopped|running> <期待するID> [--dispatch]: 判定の対象のCDを待って判定する。stopped は、続けて停止を確かめる。
_recovery_cd() {
  local mode=$1 expected=$2 dispatch=${3-} head id view log attempt
  _recovery_tool gh jq && _recovery_fetch_main || return 1
  head=$(git -C "$_RECOVERY_ROOT" rev-parse origin/main)
  _recovery_cd_target "$head" || return 1
  id=$_recovery_run_id
  if [[ -n $dispatch ]]; then
    # 起動するのは、判定の対象のCDが無いか、成功していない時だけ。同じコミットでは1回だけ起動する。
    if [[ -n $id ]]; then
      view=$(_recovery_gh run view "$id" --json status,conclusion) || { _recovery_fail "CDの実行 $id を確かめられません"; return 1; }
      view=$(jq -r '.status + " " + .conclusion' <<<"$view")
      [[ $view == completed* && $view != 'completed success' ]] || dispatch=''
    fi
    if [[ -n $dispatch ]]; then
      [[ $(_recovery_state_get CD_DISPATCHED) != "$head" ]] ||
        { _recovery_fail "このコミットのCDは起動済みです(実行 $(_recovery_state_get CD_RUN_ID))。起動し直しません。GitHubのActionsで記録を確かめてください"; return 1; }
      # 起動済みの記録は、起動が成功した直後に行う(起動した実行を一覧で見つけられなかった時に、やり直しで二重に起動しないため。
      # 起動の前の失敗では記録せず、やり直せる)。
      _recovery_state_set CD_RUN_ID '' && _recovery_dispatch_run cd.yml CD_DISPATCHED "$head" || return 1
      id=$_recovery_run_id
      _recovery_state_set CD_RUN_ID "$id" || return 1
    fi
  fi
  if [[ -z $id ]]; then
    if [[ $mode == stopped ]] && ! _recovery_cd_expected; then
      _recovery_say "停止の後に、CDの対象(supabase/ の migrations、config.toml、templates)に触れるコミットが無いため、CDは起動しません"
    else
      # マージの直後は、実行が一覧に出るまで少し待つ。
      for ((attempt = 0; attempt < 12 && ${#id} == 0; attempt++)); do
        sleep 5
        _recovery_cd_target "$head" || return 1
        id=$_recovery_run_id
      done
      [[ -n $id ]] || { _recovery_fail "mainの先頭のコミットのCDがありません。recovery cd $mode --dispatch で起動してください"; return 1; }
    fi
  fi
  if [[ -n $id ]]; then
    _recovery_run_wait "$id" || return 1
    [[ $_recovery_conclusion == success ]] ||
      { _recovery_fail "CDの実行 $id が成功していません($_recovery_conclusion)。記録を確かめて原因を直してから、recovery cd $mode --dispatch で起動してください"; return 1; }
    log=$(_recovery_gh run view "$id" --log) || { _recovery_fail "CDの実行 $id の記録を取得できません"; return 1; }
    _recovery_cd_log "$mode" "$expected" "$log" || return 1
    _recovery_say "CDの実行 $id の記録は合格です(反映先 $expected)"
  fi
  if [[ $mode == stopped ]]; then
    _recovery_stopped "$expected" || return 1
  else
    _recovery_done="CDは反映先 $expected に当たり、成功しています"
  fi
}

_recovery_op_cd() {
  local mode=$1 dispatch=${2-} prod new old main kind='' url
  [[ -z $dispatch || $dispatch == --dispatch ]] || { _recovery_fail "使い方: recovery cd <stopped|running> [--dispatch]"; return 1; }
  _recovery_tool gh jq python && _recovery_prod_ref && _recovery_main_ref || return 1
  prod=$_recovery_ref main=$_recovery_main
  new=$(_recovery_state_get NEW_REF) old=$(_recovery_state_get OLD_PROD_REF)
  # mainの本番のID(画面のPRで替える)を、状態と照合する。状態の本番と違う時は、切り替えか戻しのマージの後で、
  # 状態の本番は、CDの判定に合格した後に更新する。
  if [[ $main == "$prod" ]]; then
    :
  elif [[ -n $new && $main == "$new" ]]; then
    kind=switch
    [[ $mode == running ]] || { _recovery_fail "mainの本番のIDは新しいプロジェクト($main)です。切り替えのCDは recovery cd running で判定してください"; return 1; }
  elif [[ -n $old && $main == "$old" ]]; then
    kind=back
    [[ $mode == stopped ]] || { _recovery_fail "mainの本番のIDは旧本番($main)です。戻しのCDは recovery cd stopped で判定してください"; return 1; }
  else
    _recovery_fail "mainの本番のID($main)が、状態の本番($prod)、新しいプロジェクト(${new:-なし})、旧本番(${old:-なし})のどれとも違います。supabase/config.toml の project_id を確かめてください"
    return 1
  fi
  # 停止の確かめに使う値。
  if [[ $mode == stopped ]]; then
    if [[ $kind == back ]]; then _recovery_project_values old || return 1; else _recovery_project_values prod || return 1; fi
  fi
  _recovery_cd "$mode" "$main" "$dispatch" || return 1
  case $kind in
    switch)
      # 最初の旧本番。作り直しの後の切り替えでも変えない。
      [[ -n $old ]] || _recovery_state_set OLD_PROD_REF "$prod" || return 1
      url=https://$main.supabase.co/auth/v1/callback
      _recovery_pull_main && _recovery_state_set PROD_REF "$main" && _recovery_state_set GOOGLE_URL "$url" || return 1
      _recovery_google_client
      _recovery_say "Googleの戻り先に足すURL: $url"
      _recovery_done="本番の接続先が新しいプロジェクト($main)へ切り替わりました(旧本番 $(_recovery_state_get OLD_PROD_REF))"
      ;;
    back)
      _recovery_pull_main && _recovery_state_set PROD_REF "$main" || return 1
      url=$(_recovery_state_get GOOGLE_URL)
      if [[ -n $url ]]; then
        _recovery_google_client
        _recovery_say "Googleの戻り先から除くURL: $url"
      fi
      _recovery_done="本番の接続先が旧本番($main)へ戻り、Data APIは止まっています"
      ;;
  esac
}

_recovery_main_ref() { # origin/main の本番のIDを _recovery_main に入れる。
  _recovery_fetch_main || return 1
  _recovery_main=$(git -C "$_RECOVERY_ROOT" show origin/main:supabase/config.toml | _recovery_config_ref production /dev/stdin) ||
    _recovery_fail "mainの supabase/config.toml から本番のIDを読めません"
}

_recovery_google_client() {
  local client
  client=$(_recovery_gh variable get GOOGLE_OAUTH_PROD_CLIENT_ID) || client='(GitHubの変数 GOOGLE_OAUTH_PROD_CLIENT_ID を読めません)'
  _recovery_say "Googleの本番のクライアントID: $client"
}

# ---- 中止の記録 ----

# 新しいプロジェクトを使うのをやめたことを記録する。以後、sql base と writeback の対象にせず、Vaultの写し元にもしない。
# 完了の記録(Vault、復元、セッションの消去)はIDで照合するため、消さない(別のIDでは使われず、同じプロジェクトで続ける時は使える)。
_recovery_op_abort_new() {
  local new
  _recovery_tool python && _recovery_prod_ref && _recovery_new_ref || return 1
  new=$_recovery_ref
  if [[ $(_recovery_state_get NEW_ABORTED) != "$new" ]]; then
    _recovery_main_ref || return 1
    [[ $_recovery_main != "$new" && $(_recovery_state_get PROD_REF) != "$new" ]] ||
      { _recovery_fail "本番の接続先が新しいプロジェクト($new)のままです。先に、旧本番へ戻すPRをマージし、recovery cd stopped を実行してください"; return 1; }
    _recovery_state_set NEW_ABORTED "$new" && _recovery_state_set PREVIOUS_NEW_REF '' || return 1
  fi
  _recovery_say "使うのをやめた新しいプロジェクト: $new"
  _recovery_done="新しいプロジェクトを使うのをやめたことを記録しました"
}
