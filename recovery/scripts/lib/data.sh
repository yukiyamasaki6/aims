# shellcheck shell=bash
# 復旧用のシェルのR2とDBの操作(recovery/scripts/shell.sh が読む)。
# バックアップの一覧、取得と展開、削除ログの取得と比較、復元、版合わせ、Vault、再同期、sql、書き戻し、一時DB。

_RECOVERY_BACKUP_PATTERN='^[0-9]{8}T[0-9]{6}Z-[a-z-]+\.tar\.gz\.age$'

_recovery_aws() { # R2の値は、この呼び出しの間だけ環境変数で渡す。
  AWS_ACCESS_KEY_ID=$_RECOVERY_R2_ID AWS_SECRET_ACCESS_KEY=$_RECOVERY_R2_SECRET aws "$@"
}

# _recovery_r2_list <接頭辞>: オブジェクトの名前(接頭辞を除く)を1行ずつ出す。
_recovery_r2_list() {
  local keys
  keys=$(_recovery_aws s3api list-objects-v2 --endpoint-url "$_RECOVERY_R2_ENDPOINT" --bucket "$_RECOVERY_BUCKET" --prefix "$1" \
    --query 'Contents[].Key' --output text) || return 1
  tr '\t' '\n' <<<"$keys" | sed -n "s|^$1||p"
}

_recovery_r2_get() { # <バックアップの名前> <保存先>
  _recovery_aws s3api get-object --endpoint-url "$_RECOVERY_R2_ENDPOINT" --bucket "$_RECOVERY_BUCKET" --key "backups/$1" "$2" >/dev/null
}

_recovery_decrypt() { # <暗号化したファイル> <tarの引数...>: 復号してtarへ渡す。鍵はプロセス置換で渡す。
  local file=$1
  shift
  age -d -i <(printf '%s\n' "$_RECOVERY_AGE") "$file" | tar -xzf - "$@"
}

# ---- バックアップ ----

# _recovery_fetch_backup <名前>: R2から取得し、復号して .recovery-work/backups/<名前>/ へ展開する。場所を _recovery_backup_dir に入れる。
# 展開済みなら何もしない(既存の作業データは消さない)。
_recovery_fetch_backup() {
  local name=$1 dir=$_RECOVERY_WORK/backups/$1
  _recovery_backup_dir=$dir
  [[ -f $dir/manifest.json ]] && return 0
  _recovery_r2_values && _recovery_age_value || return 1
  mkdir -p "$_RECOVERY_WORK/backups" && rm -rf "${dir:?}.partial" "${dir:?}.age" && mkdir "$dir.partial" || return 1
  if _recovery_r2_get "$name" "$dir.age" && _recovery_decrypt "$dir.age" -C "$dir.partial" && [[ -f $dir.partial/manifest.json ]] &&
    mv "$dir.partial" "$dir"; then
    rm -f "${dir:?}.age"
    return 0
  fi
  rm -rf "${dir:?}.partial" "${dir:?}.age"
  _recovery_fail "バックアップ $name の取得、復号、展開のどれかに失敗しました"
}

# input age の確かめ: 最新のバックアップを取得して復号し、展開して消す。名前を _recovery_name に入れる。
_recovery_verify_latest_backup() {
  local names work=$_RECOVERY_WORK/verify
  _recovery_workdir || return 1
  names=$(_recovery_r2_list backups/) && _recovery_name=$(grep -E "$_RECOVERY_BACKUP_PATTERN" <<<"$names" | sort | tail -n 1) && [[ -n $_recovery_name ]] ||
    { _recovery_fail "R2にバックアップがないか、一覧を取得できません"; return 1; }
  rm -rf "${work:?}" "${work:?}.age" && mkdir "$work" || return 1
  if _recovery_r2_get "$_recovery_name" "$work.age" && _recovery_decrypt "$work.age" -C "$work" && jq '{taken_at, kind}' "$work/manifest.json"; then
    rm -rf "${work:?}" "${work:?}.age"
    return 0
  fi
  rm -rf "${work:?}" "${work:?}.age"
  _RECOVERY_AGE=''
  _recovery_fail "最新のバックアップ($_recovery_name)の取得、復号、展開のどれかに失敗しました。鍵を確かめて入れ直してください"
}

_recovery_op_backups() {
  local names name cache=$_RECOVERY_WORK/manifests
  _recovery_tool jq && _recovery_r2_values && _recovery_age_value && _recovery_workdir && mkdir -p "$cache" || return 1
  names=$(_recovery_r2_list backups/) || { _recovery_fail "バックアップの一覧を取得できません"; return 1; }
  printf '名前\t取得時刻\t種類\t利用者数\n'
  while IFS= read -r name; do
    [[ $name =~ $_RECOVERY_BACKUP_PATTERN ]] || continue
    # 利用者数は取得の記録にあるため、記録だけを復号して読む。読んだ記録は作業ディレクトリに残し、取り直さない。
    if [[ ! -f $cache/$name.json ]]; then
      _recovery_r2_get "$name" "$cache/$name.age" && _recovery_decrypt "$cache/$name.age" -O ./manifest.json >"$cache/$name.tmp" &&
        mv "$cache/$name.tmp" "$cache/$name.json"
      rm -f "${cache:?}/${name:?}.age" "${cache:?}/${name:?}.tmp"
    fi
    if [[ -f $cache/$name.json ]]; then
      jq -r --arg name "$name" '[$name, .taken_at, .kind, (.row_counts["\"auth\".\"users\""] // "不明")] | @tsv' "$cache/$name.json"
    else
      printf '%s\t(取得か復号に失敗しました)\n' "$name"
    fi
  done < <(sort <<<"$names")
  _recovery_done="バックアップの一覧を表示しました"
}

# _recovery_choose <状態のキー> <名前>: 一覧にある名前を、土台か修復の元として記録する。
_recovery_choose() {
  local key=$1 name=${2#backups/} names
  [[ $name =~ $_RECOVERY_BACKUP_PATTERN ]] || { _recovery_fail "バックアップの名前(recovery backups の1列目)を指定してください"; return 1; }
  _recovery_r2_values || return 1
  names=$(_recovery_r2_list backups/) && grep -qxF "$name" <<<"$names" || { _recovery_fail "R2にその名前のバックアップがありません"; return 1; }
  _recovery_state_set "$key" "$name" || return 1
  # 土台を替えたら、前の土台に合わせた版合わせ(準備と記録)は使わない。
  if [[ $key == BASE_NAME ]]; then
    rm -rf "${_RECOVERY_WORK:?}/align"
    _recovery_state_set ALIGNED '' || return 1
  fi
  _recovery_done="記録しました: $name"
}

_recovery_op_base() { _recovery_choose BASE_NAME "${1-}"; }
_recovery_op_source() { _recovery_choose SOURCE_NAME "${1-}"; }

# ---- 削除ログ ----

_recovery_deletions_fetch() { # <出力先>: 削除ログの利用者IDの一覧を取る。
  local names
  _recovery_r2_values && _recovery_workdir || return 1
  names=$(_recovery_r2_list deletions/) || { _recovery_fail "削除ログの一覧を取得できません"; return 1; }
  printf '%s' "${names:+$names$'\n'}" >"$1"
}

# 一覧を取り直して比べる。IDは出さない。差があれば、一覧を最新に替え、前の一覧で行った復元の記録を外して、失敗にする
# (前の一覧で復元したDBには、差の利用者のデータが残っているおそれがあるため)。
_recovery_deletions_compare() {
  local list=$_RECOVERY_WORK/deletions.txt
  [[ -f $list ]] || { _recovery_fail "削除ログの一覧がありません。recovery deletions を実行してください"; return 1; }
  _recovery_deletions_fetch "$list.latest" || return 1
  if cmp -s <(sort "$list") <(sort "$list.latest"); then
    rm -f "${list:?}.latest"
    return 0
  fi
  mv "$list.latest" "$list" && _recovery_state_set RESTORED_NEW '' && _recovery_state_set RESTORED_LOCAL '' && _recovery_state_set ALIGNED ''
  _recovery_fail "削除ログの一覧が、取得した時から変わっています。一覧を最新に替え、前の一覧での復元の記録を外しました。復元からやり直してください"
}

_recovery_op_deletions() {
  local list=$_RECOVERY_WORK/deletions.txt
  if [[ ${1-} == --compare ]]; then
    _recovery_deletions_compare || return 1
    _recovery_done="削除ログの一覧は、取得した時から変わっていません($(wc -l <"$list")件)"
  elif [[ -f $list ]]; then
    _recovery_done="削除ログの一覧は取得済みです($(wc -l <"$list")件)。取り直して比べるには recovery deletions --compare"
  else
    _recovery_deletions_fetch "$list" || return 1
    _recovery_done="削除ログの一覧を取得しました($(wc -l <"$list")件)"
  fi
}

# ---- 復元 ----

# _recovery_prepare_migrations <取得のディレクトリ> <出力先>: 取得の版のmigrationだけを持つ作業ディレクトリを作る。
_recovery_prepare_migrations() {
  local commit
  commit=$(jq -r '.commit // empty' "$1/manifest.json")
  git -C "$_RECOVERY_ROOT" cat-file -e "$commit^{commit}" 2>/dev/null || git -C "$_RECOVERY_ROOT" fetch -q origin "$commit" ||
    { _recovery_fail "取得の時点のコミット($commit)を取得できません"; return 1; }
  rm -rf "${2:?}" && mkdir -p "$(dirname "$2")" && python3 "$_RECOVERY_SCRIPTS/prepare-restore.py" "$1" "$2" ||
    _recovery_fail "migrationの準備に失敗しました"
}

_recovery_db_push() { # <ID|local> <作業ディレクトリ>: migrationを適用する。接続先はURLで渡し、linkの状態を使わない。
  local url=$_RECOVERY_LOCAL_URL password=postgres
  if [[ $1 != local ]]; then url=${_RECOVERY_DB[$1]} password=${_RECOVERY_PW[$1]}; fi
  PGPASSWORD=$password supabase db push --workdir "$2" --remote="$url" --skip-vault --yes
}

# _recovery_apply_backup <ID|local> <取得のディレクトリ> <作業の名前>: migrationの適用、復元、削除ログの利用者の確かめ。
_recovery_apply_backup() {
  local target=$1 dir=$2 work=$_RECOVERY_WORK/$3 url=$_RECOVERY_LOCAL_URL password=postgres
  if [[ $target != local ]]; then url=${_RECOVERY_DB[$target]} password=${_RECOVERY_PW[$target]}; fi
  _recovery_prepare_migrations "$dir" "$work/migrations" || return 1
  _recovery_db_push "$target" "$work/migrations" ||
    { _recovery_fail "migrationの適用に失敗しました。理由を確かめて、同じ操作をやり直してください"; return 1; }
  DATABASE_URL=$url PGPASSWORD=$password "$_RECOVERY_SCRIPTS/restore-db.sh" "$dir" "$_RECOVERY_WORK/deletions.txt" ||
    { _recovery_fail "復元に失敗しました。上の表示と recovery/procedures/01_triage.md の「復元に失敗した場合」に従ってください"; return 1; }
  TARGET_URL=$url PGPASSWORD=$password "$_RECOVERY_SCRIPTS/check-recovery.sh" deletions "$_RECOVERY_WORK/deletions.txt" ||
    _recovery_fail "復元したDBに、削除ログの利用者が残っています"
}

_recovery_restore_new() {
  local ref name count
  _recovery_new_ref || return 1
  ref=$_recovery_ref
  if [[ $(_recovery_state_get RESTORED_NEW) == "$ref" ]]; then
    _recovery_done="新しいプロジェクト($ref)へは復元済みです"
    return 0
  fi
  _recovery_base_name || return 1
  name=$_recovery_name
  [[ -f $_RECOVERY_WORK/deletions.txt ]] || { _recovery_fail "削除ログの一覧がありません。recovery deletions を実行してください"; return 1; }
  _recovery_tool aws age python supabase psql jq && _recovery_project_values new || return 1
  [[ $ref != "$(_recovery_state_get PROD_REF)" && $ref != "$(_recovery_config_ref preview)" && ${_RECOVERY_DB[$ref]} == *"postgres.$ref@"* ]] ||
    { _recovery_fail "復元先が、本番かプレビューか、記録した新しいプロジェクトと違います"; return 1; }
  count=$(_recovery_psql "$ref" read -c 'select count(*) from auth.users') && [[ $count == 0 ]] ||
    { _recovery_fail "新しいプロジェクト($ref)に利用者が居ます。空のプロジェクトを作り直してください"; return 1; }
  _recovery_fetch_backup "$name" && _recovery_apply_backup "$ref" "$_recovery_backup_dir" "restore-$ref" || return 1
  _recovery_state_set RESTORED_NEW "$ref" || return 1
  _recovery_done="土台($name)を新しいプロジェクト($ref)へ復元しました"
}

# 一時DBを止めて消す。消すのは、このシェルが作る名前のDBとネットワークだけ。
_recovery_local_db_remove() {
  _recovery_tool supabase docker || return 1
  supabase stop --no-backup --project-id "$_RECOVERY_LOCAL_NAME" >/dev/null ||
    { _recovery_fail "一時DB($_RECOVERY_LOCAL_NAME)を止められません"; return 1; }
  docker network rm "$_RECOVERY_LOCAL_NAME" >/dev/null 2>&1
  rm -rf "${_RECOVERY_WORK:?}/local-db" "${_RECOVERY_WORK:?}/align"
  _recovery_state_set LOCAL_DB '' && _recovery_state_set RESTORED_LOCAL '' && _recovery_state_set ALIGNED ''
}

# 一時DBを、公開先を127.0.0.1に限るDockerのネットワークで作る。seedは当てない。
_recovery_local_db_create() {
  local dir=$_RECOVERY_WORK/local-db ports
  _recovery_state_set LOCAL_DB "$_RECOVERY_LOCAL_NAME" || return 1
  docker network create -o com.docker.network.bridge.host_binding_ipv4=127.0.0.1 "$_RECOVERY_LOCAL_NAME" >/dev/null &&
    mkdir -p "$dir/supabase" &&
    printf 'project_id = "%s"\n\n[db]\nport = %s\nmajor_version = 17\n\n[db.seed]\nenabled = false\n' \
      "$_RECOVERY_LOCAL_NAME" "$_RECOVERY_LOCAL_PORT" >"$dir/supabase/config.toml" &&
    supabase db start --workdir "$dir" --network-id "$_RECOVERY_LOCAL_NAME" ||
    { _recovery_fail "一時DBを起動できません"; return 1; }
  ports=$(docker port "supabase_db_$_RECOVERY_LOCAL_NAME") && [[ -n $ports ]] &&
    ! grep -qvE -- "-> 127\.0\.0\.1:$_RECOVERY_LOCAL_PORT\$" <<<"$ports" && return 0
  _recovery_local_db_remove
  _recovery_fail "一時DBの公開先が 127.0.0.1:$_RECOVERY_LOCAL_PORT だけではないため、破棄しました"
}

# 一時DBは、復元のたびに作り直す(別の修復の元、失敗した復元、前の削除ログでの復元を使わない)。
_recovery_restore_local() {
  local name
  name=$(_recovery_state_get SOURCE_NAME)
  [[ -n $name ]] || { _recovery_fail "修復の元がありません。recovery source <名前> で選んでください"; return 1; }
  if [[ $(_recovery_state_get RESTORED_LOCAL) == "$name" ]]; then
    _recovery_done="修復の元($name)は一時DBへ復元済みです"
    return 0
  fi
  [[ -f $_RECOVERY_WORK/deletions.txt ]] || { _recovery_fail "削除ログの一覧がありません。recovery deletions を実行してください"; return 1; }
  _recovery_tool aws age python supabase docker psql jq && _recovery_fetch_backup "$name" || return 1
  if [[ -n $(_recovery_state_get LOCAL_DB) ]]; then _recovery_local_db_remove || return 1; fi
  _recovery_local_db_create && _recovery_apply_backup local "$_recovery_backup_dir" restore-local || return 1
  _recovery_state_set RESTORED_LOCAL "$name" || return 1
  _recovery_done="修復の元($name)を一時DBへ復元しました"
}

_recovery_op_restore() {
  "_recovery_restore_$1"
}

_recovery_op_align() {
  local apply=${1-} source base work=$_RECOVERY_WORK/align/migrations source_dir
  [[ -z $apply || $apply == --apply ]] || { _recovery_fail "使い方: recovery align [--apply]"; return 1; }
  source=$(_recovery_state_get RESTORED_LOCAL)
  [[ -n $source ]] || { _recovery_fail "一時DBへの復元が済んでいません(recovery restore local)"; return 1; }
  _recovery_tool jq python supabase && _recovery_base_name || return 1
  base=$_recovery_name
  if [[ $(_recovery_state_get ALIGNED) == "$base" ]]; then
    _recovery_done="一時DBは土台($base)の版にそろっています"
    return 0
  fi
  _recovery_fetch_backup "$source" || return 1
  source_dir=$_recovery_backup_dir
  _recovery_fetch_backup "$base" || return 1
  if [[ $(jq -c '.migration_versions | sort' "$source_dir/manifest.json") == "$(jq -c '.migration_versions | sort' "$_recovery_backup_dir/manifest.json")" ]]; then
    _recovery_state_set ALIGNED "$base" || return 1
    _recovery_done="修復の元と土台の版は同じです。何もしません"
  elif [[ -z $apply ]]; then
    # 運営者が原因のファイルを置き換えた準備は、作り直さない。
    [[ -d $work ]] || _recovery_prepare_migrations "$_recovery_backup_dir" "$work" || return 1
    _recovery_say "版が違います。土台の版までのmigrationを準備しました: $work/supabase/migrations"
    _recovery_say "migrationが原因の場合は、この中の原因のファイルを無害な内容に置き換えてください(リポジトリのファイルは変えない)"
    _recovery_done="準備しました。続けて recovery align --apply を実行してください"
  else
    [[ -d $work ]] || { _recovery_fail "先に recovery align で準備してください"; return 1; }
    _recovery_db_push local "$work" || { _recovery_fail "一時DBへのmigrationの適用に失敗しました。この一時DBは使わず、理由を調べてください"; return 1; }
    _recovery_state_set ALIGNED "$base" || return 1
    _recovery_done="一時DBを土台($base)の版にそろえました"
  fi
}

# ---- Vault ----

# _recovery_vault_read <ID>: Vaultの2件を _recovery_vault_endpoint と _recovery_vault_key に入れる(無ければ空)。値は出さない。
_recovery_vault_read() {
  _recovery_vault_endpoint=$(_recovery_psql "$1" read -c "select decrypted_secret from vault.decrypted_secrets where name = 'account_deletion_log_endpoint'") &&
    _recovery_vault_key=$(_recovery_psql "$1" read -c "select decrypted_secret from vault.decrypted_secrets where name = 'account_deletion_log_key'")
}

# _recovery_vault_register <ID> <送り先> <鍵>: 2件を1つのトランザクションで登録する。値は、psqlの環境変数でだけ渡す。
_recovery_vault_register() {
  local result
  result=$(
    RECOVERY_VAULT_ENDPOINT=$2 RECOVERY_VAULT_KEY=$3 _recovery_psql "$1" write -1 -f - <<'SQL'
\getenv endpoint RECOVERY_VAULT_ENDPOINT
\getenv authkey RECOVERY_VAULT_KEY
select vault.create_secret(:'endpoint', 'account_deletion_log_endpoint') is not null;
select vault.create_secret(:'authkey', 'account_deletion_log_key') is not null;
SQL
  ) && [[ $result == $'t\nt' ]]
}

_recovery_vault_copy() {
  local new source endpoint key
  _recovery_new_ref && _recovery_project_values new || return 1
  new=$_recovery_ref
  # 写し元は、このシェルが持つ値。無ければ、最初の写しは旧本番、作り直しでは前の新しいプロジェクトから読む
  # (旧本番は一時停止の後は読めないため、作り直しでは読まない)。前の新しいプロジェクトにVaultを登録していなければ、最初の写しと同じに扱う。
  if [[ -z $_RECOVERY_VAULT_KEY ]]; then
    source=$(_recovery_state_get PREVIOUS_NEW_REF)
    if [[ -n $source && $source != "$new" && $(_recovery_state_get VAULT_DONE) == "$source" ]]; then
      source=previous
    elif [[ -n $(_recovery_state_get OLD_PROD_REF) ]]; then
      source=old
    else
      source=prod
    fi
    _recovery_project_values "$source" && [[ $_recovery_ref != "$new" ]] && _recovery_vault_read "$_recovery_ref" &&
      [[ $_recovery_vault_endpoint == https://* && -n $_recovery_vault_key ]] ||
      { _recovery_fail "${_recovery_reason:-写し元($_recovery_ref)のVaultの2件を読めません}"; return 1; }
    _RECOVERY_VAULT_ENDPOINT=$_recovery_vault_endpoint _RECOVERY_VAULT_KEY=$_recovery_vault_key
  fi
  endpoint=$_RECOVERY_VAULT_ENDPOINT key=$_RECOVERY_VAULT_KEY
  _recovery_vault_read "$new" || { _recovery_fail "新しいプロジェクトのVaultを読めません"; return 1; }
  if [[ -z $_recovery_vault_endpoint && -z $_recovery_vault_key ]]; then
    _recovery_vault_register "$new" "$endpoint" "$key" || { _recovery_fail "新しいプロジェクトのVaultへ登録できません"; return 1; }
    _recovery_done="Vaultの2件を新しいプロジェクト($new)へ登録しました(値は表示しません)"
  elif [[ $_recovery_vault_endpoint == "$endpoint" && $_recovery_vault_key == "$key" ]]; then
    _recovery_done="Vaultの2件は新しいプロジェクト($new)に登録済みで、元の値と一致します"
  else
    _recovery_vault_endpoint='' _recovery_vault_key=''
    _recovery_fail "新しいプロジェクトのVaultに、元と違う値が登録されています"
    return 1
  fi
  _recovery_vault_endpoint='' _recovery_vault_key=''
  _recovery_state_set VAULT_DONE "$new"
}

# 旧本番が消えた場合。鍵を作り、Workerの authKey と新しいプロジェクトのVaultへ入れる。鍵は保存しない。
# 前提(実物で未確認): `npx wrangler@4 secret put` が、端末でない標準入力から値を受ける。
_recovery_vault_new_key() {
  local new key
  _recovery_new_ref && _recovery_project_values new && _recovery_worker_value && _recovery_tool python || return 1
  new=$_recovery_ref
  if [[ $(_recovery_state_get VAULT_DONE) == "$new" ]]; then
    _recovery_done="Vaultの2件は新しいプロジェクト($new)に登録済みです"
    return 0
  fi
  _recovery_vault_read "$new" && [[ -z $_recovery_vault_endpoint && -z $_recovery_vault_key ]] ||
    { _recovery_vault_endpoint='' _recovery_vault_key=''; _recovery_fail "新しいプロジェクトのVaultを読めないか、既に値があります"; return 1; }
  key=$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))') && [[ -n $key ]] || { _recovery_fail "鍵を作れません"; return 1; }
  (cd "$_RECOVERY_ROOT/apps/account-deletion-log" && printf '%s' "$key" | npx wrangler@4 secret put authKey) ||
    { _recovery_fail "Workerの authKey を入れられません(npx wrangler@4 login を済ませてください)"; return 1; }
  _recovery_vault_register "$new" "$_RECOVERY_WORKER" "$key" ||
    { _recovery_fail "Workerの鍵は替えましたが、新しいプロジェクトのVaultへ登録できません。同じ操作をやり直してください(鍵を作り直します)"; return 1; }
  _recovery_state_set VAULT_DONE "$new" || return 1
  _recovery_done="鍵を作り、Workerと新しいプロジェクト($new)のVaultへ入れました(値は表示しません)"
}

_recovery_op_vault() {
  _recovery_tool psql || return 1
  "_recovery_vault_${1//-/_}"
}

# ---- 再同期、sql、書き戻し ----

_recovery_op_resync() {
  local role=$1 again=${2-} ref key=RESYNC_PROD sql
  [[ -z $again || $again == --again ]] || { _recovery_fail "使い方: recovery resync <prod|new> [--again]"; return 1; }
  # 同期世代を替える。端末は、サーバーの記録の写しを取り直し、未送信の記録を送る。
  sql='insert into public.sync_generation (generation) values (gen_random_uuid()) on conflict (id) do update set generation = excluded.generation, created_at = now();'
  if [[ $role == new ]]; then
    _recovery_new_ref || return 1
    [[ $(_recovery_state_get PROD_REF) == "$_recovery_ref" ]] ||
      { _recovery_fail "新しいプロジェクトの再同期は、切り替えのCDの判定の後に行います(recovery cd running)"; return 1; }
    key=RESYNC_NEW sql="delete from auth.refresh_tokens; delete from auth.sessions; $sql"
  fi
  _recovery_project_values "$role" || return 1
  ref=$_recovery_ref
  if [[ $(_recovery_state_get "$key") == "$ref" && -z $again ]]; then
    _recovery_done="再同期は済んでいます($ref)。書き戻しをやり直した時は --again を付けてください"
    return 0
  fi
  _recovery_psql "$ref" write -1 -c "$sql" || { _recovery_fail "再同期のSQLに失敗しました(確定していません)"; return 1; }
  _recovery_state_set "$key" "$ref" || return 1
  _recovery_done="再同期しました($ref)"
}

# _recovery_role_values <ID>: そのIDの役割(本番か新しいプロジェクト)の値を用意する。
_recovery_role_values() {
  if [[ $1 == "$(_recovery_state_get NEW_REF)" ]]; then _recovery_project_values new; else _recovery_project_values prod; fi
}

# 対話のpsqlを、作業ディレクトリで開く(\copy のファイルは作業ディレクトリに置かれる)。
# 本番と土台は読み取り専用で開く(書き込みの経路は writeback だけ)。一時DBは捨てる前提の写しなので、書き込める(比較用の一時表を作る)。
_recovery_op_sql() {
  local target=$1 ref=local url=$_RECOVERY_LOCAL_URL password=postgres
  (($# == 1)) || { _recovery_fail "使い方: recovery sql <prod|local|base>"; return 1; }
  _recovery_tool psql && _recovery_workdir || return 1
  case $target in
    local) [[ -n $(_recovery_state_get LOCAL_DB) ]] || { _recovery_fail "一時DBがありません(recovery restore local)"; return 1; } ;;
    base) _recovery_base_ref && _recovery_role_values "$_recovery_ref" || return 1 ;;
    prod) _recovery_project_values prod || return 1 ;;
  esac
  if [[ $target == local ]]; then
    _recovery_say "一時DBの接続を開きます(書き込めます)。\\q で終えます"
    (cd "$_RECOVERY_WORK" && PGPASSWORD=$password psql "$url" -X <&"$_recovery_in")
  else
    ref=$_recovery_ref url=${_RECOVERY_DB[$ref]} password=${_RECOVERY_PW[$ref]}
    # 読み取り専用は、接続の最初の文で設定する(起動時に読むファイルで渡す)。
    printf '\\set QUIET on\nset default_transaction_read_only = on;\n\\unset QUIET\n' >"$_RECOVERY_WORK/psqlrc-readonly"
    _recovery_say "読み取り専用の接続を開きます($ref)。\\q で終えます"
    (cd "$_RECOVERY_WORK" && PGPASSWORD=$password PSQLRC=$_RECOVERY_WORK/psqlrc-readonly psql "$url" <&"$_recovery_in")
  fi || { _recovery_fail "psqlが失敗で終わりました"; return 1; }
  _recovery_done="psqlを終えました($ref)"
}

# 書き戻しのSQLのファイルと check-writeback.sql を、1つのトランザクションで実行する。失敗か、確かめが合格でなければ、確定しない。
# ファイルには begin、commit、check-writeback.sql の読み込みを書かない(この操作が行う)。ファイルの文が、トランザクションの最初の文になる。
_recovery_op_writeback() {
  local file=${1-} ref next
  _recovery_workdir || return 1
  # 名前だけなら、作業ディレクトリのファイルを使う。
  [[ $file == /* || ! -f $_RECOVERY_WORK/$file ]] || file=$_RECOVERY_WORK/$file
  [[ -n $file && -f $file ]] ||
    { _recovery_fail "書き戻しのSQLのファイルがありません(作業ディレクトリ $_RECOVERY_WORK に置いて、名前を渡してください)"; return 1; }
  file=$(cd "$(dirname "$file")" && pwd)/$(basename "$file")
  # 行頭か、行の途中の「;」の後の begin、commit、rollback、abort と、行の途中の「;」の後の end を拒む
  # (ファイルが確定させると、確かめが不合格でも書き込みが残るため)。行頭の end は、DOブロックの終わりと区別できないため見ない。
  ! grep -qiE '(^|;)[[:space:]]*((begin|start[[:space:]]+transaction)([[:space:]]+(work|transaction))?[[:space:]]*;|(commit|rollback|abort)([[:space:]]+(work|transaction))?[[:space:]]*(;|$))|;[[:space:]]*end([[:space:]]+(work|transaction))?[[:space:]]*(;|$)' "$file" ||
    { _recovery_fail "ファイルに begin、commit、end、rollback の文があります。書かないでください(この操作が1つのトランザクションで実行し、確かめの後に確定します)"; return 1; }
  _recovery_base_ref || return 1
  ref=$_recovery_ref
  if [[ $ref == "$(_recovery_state_get NEW_REF)" ]]; then
    _recovery_say "書き戻し先: 新しいプロジェクト($ref)"
    next='recovery/procedures/06_switch.md の5'
    _recovery_project_values new || return 1
  else
    _recovery_say "書き戻し先: 本番($ref)"
    next='recovery/procedures/05_resume.md の2'
    # 止めたままの本番へ書き戻す。直前に、止まったままかを確かめる。
    _recovery_project_values prod && _recovery_stopped "$ref" || return 1
  fi
  _recovery_deletions_compare || return 1
  (cd "$_RECOVERY_WORK" && _recovery_psql "$ref" write -1 -f "$file" -f "$_RECOVERY_SCRIPTS/check-writeback.sql") ||
    { _recovery_fail "書き戻しは確定していません(SQLが失敗したか、確かめが合格ではありません)"; return 1; }
  _recovery_done="書き戻しを確定しました($ref)。次は $next"
}
