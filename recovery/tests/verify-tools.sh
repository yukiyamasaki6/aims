#!/usr/bin/env bash
# 復旧用のシェル(recovery/scripts/shell.sh、lib/)、接続先の読み出し(project-ref.py)、ワークフローの接続先、
# 手順書と部品の一致を検証する(recovery/mechanism.md)。
# 復旧用のシェルは、擬似端末の対話のbashで動かす。外部の道具(gh、aws、age、age-keygen、supabase、docker、npx、sleep)は
# recovery/tests/fakes/ の偽物に、curlとpsqlは接続先だけを差し替える包みにする。git、jq、check-recovery.shなどは本物を使う。
# 本番・プレビュー・R2・GitHubなどの外部へは接続しない(127.0.0.1だけ)。実際のリポジトリの作業ツリーには触れず、
# 一時ディレクトリのクローン(origin役のbareリポジトリつき)で動かす。接続先のIDは偽の20文字にする。
# CIでは、DBテストのジョブ(.github/workflows/ci.ymlのDB Test)で、verify-checks.shの後に実行する。
#
# 使い方: VERIFY_TOOLS_DATABASE_URL=<DBサーバーの接続先> recovery/tests/verify-tools.sh [場面の名前の正規表現]
# 環境変数: VERIFY_TOOLS_DATABASE_URL(必須。既定は無い)。このDBサーバーに使い捨てのDBを作り、終了時に消す。既存のDBの中身は変えない。
#   手元では、自分で起動したPostgres(例: docker run --rm -e POSTGRES_PASSWORD=<値> -p 127.0.0.1:<port>:5432 postgres:17)を渡す。
#   他の作業と共有しているローカルのSupabaseのDBサーバーは渡さない。
# 引数: 場面の名前の正規表現を渡すと、名前が当てはまる場面だけを実行する(原因を調べる時に使う。CIでは渡さない)。
set -euo pipefail

if [[ -z ${VERIFY_TOOLS_DATABASE_URL:-} ]]; then
  echo "VERIFY_TOOLS_DATABASE_URLがありません。使い捨てのDBを作るDBサーバーの接続先を明示して渡してください(既定はありません。共有のDBに作らないためです)" >&2
  exit 2
fi
only=${1:-}

repo_root=$(cd "$(dirname "$0")/../.." && pwd)
tests_dir=$repo_root/recovery/tests
cd "$repo_root"

# 偽物が無いと、PATHの後ろの実物が呼ばれる。始める前に確かめる。
for fake in gh aws age age-keygen supabase docker npx sleep curl psql; do
  [[ -x $tests_dir/fakes/$fake ]] || { echo "偽物がないか、実行できません: recovery/tests/fakes/$fake" >&2; exit 2; }
done

work=$(mktemp -d)
failures=0
session_pid=""
stub_pid=""
scratch_database=verify_tools_$$
real_psql=$(command -v psql)
real_curl=$(command -v curl)
real_sleep=$(command -v sleep)
python_dir=$(dirname "$(python3 -c 'import sys; print(sys.executable)')")
server_url=$VERIFY_TOOLS_DATABASE_URL
scratch_url=$(python3 -c 'import sys, urllib.parse as u
parts = u.urlsplit(sys.argv[1]); print(u.urlunsplit(parts._replace(path="/" + sys.argv[2])))' "$server_url" "$scratch_database")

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
    echo "FAIL $1: [$2] がありません: $3" >&2
    failures=$((failures + 1))
  fi
}

check_lacks() { # check_lacks <名前> <含まれない文字列> <文章>
  if [[ $3 != *"$2"* ]]; then
    echo "ok   $1"
  else
    echo "FAIL $1: [${2:0:12}...] があります" >&2
    failures=$((failures + 1))
  fi
}

scratch_psql() {
  "$real_psql" "$scratch_url" -X -At -v ON_ERROR_STOP=1 "$@"
}

cleanup() {
  local status=$?
  set +e
  exec 7>&- 8<&-
  [[ -n $session_pid ]] && kill "$session_pid" 2>/dev/null
  [[ -n $stub_pid ]] && kill "$stub_pid" 2>/dev/null
  "$real_psql" "$server_url" -X -q -c "drop database if exists $scratch_database with (force)" >/dev/null 2>&1
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

# 偽の値。接続先のIDは、形(英小文字20文字)だけが実物と同じである。
prod_ref=vtprodaaaaaaaaaaaaaa
preview_ref=vtpreviewbbbbbbbbbbb
new_ref=vtnewcccccccccccccccc
new_ref=${new_ref:0:20}
second_new_ref=vtsecondnewdddddddddd
second_new_ref=${second_new_ref:0:20}
other_ref=vtothereeeeeeeeeeeee
pooler_host=aws-0-ap-northeast-1.pooler.supabase.com
publishable_key=sb_publishable_verify_tools_fake_key
other_publishable_key=sb_publishable_verify_tools_other_key
connection_of() { echo "postgresql://postgres.$1@$pooler_host:5432/postgres"; }
prod_connection=$(connection_of "$prod_ref")
new_connection=$(connection_of "$new_ref")
# 目印の秘密。DBのパスワードは前後に空白を含む。
db_password="  verify-tools-db-password-mark $$  "
new_db_password="verify-tools-new-db-password-mark-$$"
embedded_password="verify-tools-embedded-password-mark-$$"
r2_access_key_id="verifytoolsr2accesskeyid$$"
r2_secret="verify-tools-r2-secret-mark-$$"
age_key="AGE-SECRET-KEY-1VERIFYTOOLSMARK$$"
vault_value="https://verify-tools-vault-value-mark-$$"
worker_url=https://verify-tools-worker.example.test
printf '%s\n' "$db_password" "$new_db_password" "$embedded_password" "$r2_secret" "$age_key" "$vault_value" >"$work/markers"
sha_of() { printf '%s' "$1" | sha256sum | cut -d' ' -f1; }

mkdir "$work/records" "$work/template"

# ---- 接続先の読み出し(project-ref.py) ----
project_ref=recovery/scripts/project-ref.py
valid_config() {
  printf '[remotes.production]\nproject_id = "%s"\n\n[remotes.preview]\nproject_id = "%s"\n' "$prod_ref" "$preview_ref"
}
valid_config >"$work/config-valid.toml"
for remote in "production $prod_ref" "preview $preview_ref"; do
  check "正しい形のconfig.tomlの${remote% *}: 標準出力はIDの1行だけで終了0" "${remote#* }:0" \
    "$(status=0; stdout=$(python3 "$project_ref" "${remote% *}" "$work/config-valid.toml" 2>/dev/null) || status=$?; echo "$stdout:$status")"
done
# ref_fails <名前> <config.toml> [引数...]: 終了0でなく、標準出力が空であること(ref=$(…)が値を持たない)。
ref_fails() {
  local name=$1 config=$2 status=0 stdout
  shift 2
  stdout=$(python3 "$project_ref" "$@" "$config" 2>/dev/null) || status=$?
  check "$name: 終了0でなく、標準出力が空" "true:" "$([[ $status -ne 0 ]] && echo true || echo false):$stdout"
}
valid_config | sed '2d' >"$work/config-missing.toml"
ref_fails "productionのproject_idが無い" "$work/config-missing.toml" production
valid_config | sed "2s/$prod_ref/${prod_ref:0:19}/" >"$work/config-short.toml"
ref_fails "project_idが19文字" "$work/config-short.toml" production
valid_config | sed "2s/$prod_ref/\$(id)aaaaaaaaaaaaaaa/" >"$work/config-shell.toml"
ref_fails "project_idが英小文字でない文字(\$(id))を含む" "$work/config-shell.toml" production
valid_config | sed "s/$preview_ref/$prod_ref/" >"$work/config-same.toml"
ref_fails "productionとpreviewが同じID(production)" "$work/config-same.toml" production
ref_fails "productionとpreviewが同じID(preview)" "$work/config-same.toml" preview
valid_config | sed '1s/\]$//' >"$work/config-broken.toml"
ref_fails "TOMLとして読めない" "$work/config-broken.toml" production
ref_fails "引数が未知" "$work/config-valid.toml" staging
check "引数が無い: 終了0でなく、標準出力が空" "true:" \
  "$(status=0; stdout=$(python3 "$project_ref" 2>/dev/null) || status=$?; echo "$([[ $status -ne 0 ]] && echo true || echo false):$stdout")"
for remote in production preview; do
  check "リポジトリのsupabase/config.tomlの$remote: 終了0" 0 "$(python3 "$project_ref" "$remote" >/dev/null 2>&1; echo $?)"
done

# ---- ワークフローの接続先、手順書と部品の一致(静的検査) ----
# 実際の本番とプレビューのIDは、手順書に残っていないことの検査にだけ使う(出力しない)。
static_findings=$(python3 - "$repo_root" <<'PY'
import pathlib, re, subprocess, sys, tomllib

root = pathlib.Path(sys.argv[1])
findings = []


def files(*paths):
    listed = subprocess.run(["git", "-C", str(root), "ls-files", "--cached", "--others", "--exclude-standard", "--", *paths],
                            capture_output=True, text=True, check=True).stdout.split("\n")
    return [root / name for name in listed if name and (root / name).is_file()]


def lines_of(path):
    try:
        return path.read_text(encoding="utf-8").split("\n")
    except UnicodeDecodeError:
        return []


# CDと毎日のバックアップは、mainの実行だけが、config.tomlから読んだ本番のIDへlinkし、読めなければlinkの前に止まる。
for name in ("cd.yml", "backup.yml"):
    lines = lines_of(root / ".github/workflows" / name)
    links = [number for number, line in enumerate(lines) if "supabase link" in line]
    if len(links) != 1 or 'supabase link --project-ref "$ref"' not in lines[links[0]]:
        findings.append(f'{name}: supabase link は1件で、--project-ref "$ref" の形にする')
        continue
    start = max(number for number in range(links[0] + 1) if re.match(r"\s*- ", lines[number]))
    step = lines[start:links[0]]
    if not any("ref=$(python3 recovery/scripts/project-ref.py production)" in line for line in step):
        findings.append(f"{name}: linkと同じ手順の中で、linkより前に ref=$(python3 recovery/scripts/project-ref.py production) が要る")
    if not any("$GITHUB_REF != refs/heads/main" in line for line in lines[:links[0]]):
        findings.append(f"{name}: linkより前に、main以外の実行を止める判定が要る")
    if not any("本番のプロジェクト: $ref" in line for line in step):
        findings.append(f"{name}: linkと同じ手順の中で、linkより前に「本番のプロジェクト: $ref」を出す行が要る")
# プレビューDBの同期も、config.tomlから読んだプレビューのIDへlinkし、読めなければlinkの前に止まる。
lines = lines_of(root / ".github/workflows/sync-preview-db.yml")
links = [number for number, line in enumerate(lines) if "supabase link" in line]
if len(links) != 1 or 'supabase link --project-ref "$ref"' not in lines[links[0]]:
    findings.append('sync-preview-db.yml: supabase link は1件で、--project-ref "$ref" の形にする')
else:
    start = max(number for number in range(links[0] + 1) if re.match(r"\s*- ", lines[number]))
    step = lines[start:links[0]]
    if not any("ref=$(python3 recovery/scripts/project-ref.py preview)" in line for line in step):
        findings.append("sync-preview-db.yml: linkと同じ手順の中で、linkより前に ref=$(python3 recovery/scripts/project-ref.py preview) が要る")
for path in files(".github"):
    for variable in ("SUPABASE_PROD_PROJECT_ID", "SUPABASE_PREVIEW_PROJECT_ID"):
        if any(variable in line for line in lines_of(path)):
            findings.append(f"{path.relative_to(root)}: 変数 {variable} を参照している")

# 移動前のREADMEの節、手順としてのREADME、統合、改名、削除の前のファイル(operations.md、writeback.md、templates.md、templates/、番号の無い手順書)への参照が残っていない。
old_references = [re.compile(pattern) for pattern in (
    r"README\.md#", r"README\.md.{0,3}の「", r"手順.{0,12}README\.md",
    r"operations\.md", r"writeback\.md", r"templates\.md", r"recovery/templates/", r"templates/(notices|incident-record)\.md",
    r"(?<![0-9]_)\b(triage|prepare|stop|repair|resume|switch|aftercare)\.md")]
for path in files("recovery", "docs", "apps", "supabase/tests"):
    if (root / "recovery/tests") in path.parents:
        continue
    for number, line in enumerate(lines_of(path), 1):
        if any(pattern.search(line) for pattern in old_references):
            findings.append(f"{path.relative_to(root)}:{number}: 移動、統合、改名の前のファイルへの参照が残っている")

# recovery/ のMarkdownの相対リンクの先が実在し、入口から手順書の全ファイルへたどれる。
markdown = [path for path in files("recovery") if path.suffix == ".md"]
links_from = {}
for path in markdown:
    targets = set()
    for target in re.findall(r"\]\(([^)\s]+)\)", "\n".join(lines_of(path))):
        if re.match(r"[a-z]+:|#", target):
            continue
        resolved = (path.parent / target.split("#")[0]).resolve()
        if not resolved.exists():
            findings.append(f"{path.relative_to(root)}: リンク先がありません: {target}")
        targets.add(resolved)
    links_from[path.resolve()] = targets


def reachable(start):
    seen, queue = set(), [start.resolve()]
    while queue:
        current = queue.pop()
        if current in seen:
            continue
        seen.add(current)
        queue.extend(links_from.get(current, ()))
    return seen


procedures = root / "recovery/procedures"
if (procedures / "01_triage.md").resolve() not in reachable(root / "recovery/README.md"):
    findings.append("recovery/README.md から procedures/01_triage.md へたどれない")
from_triage = reachable(procedures / "01_triage.md")
for name in ("02_prepare.md", "03_stop.md", "04_repair.md", "05_resume.md", "06_switch.md", "07_aftercare.md"):
    if (procedures / name).resolve() not in from_triage:
        findings.append(f"procedures/01_triage.md から procedures/{name} へたどれない")

# recovery/ のどのファイルにも、本番とプレビューのIDを書かない。
remotes = tomllib.loads((root / "supabase/config.toml").read_text())["remotes"]
project_ids = [remotes[name]["project_id"] for name in ("production", "preview")]
for path in files("recovery"):
    if any(project_id in line for line in lines_of(path) for project_id in project_ids):
        findings.append(f"{path.relative_to(root)}: 本番かプレビューのプロジェクトのIDが書かれている")

print("\n".join(findings))
PY
)
check "ワークフローはconfig.tomlの本番のIDへlinkし、手順書に古い参照、切れたリンク、たどれないファイル、プロジェクトのIDが無い" "" "$static_findings"

# ---- 復旧用のシェルを動かす環境 ----
# 使い捨てのDB。
"$real_psql" "$server_url" -X -q -v ON_ERROR_STOP=1 -c "create database $scratch_database" >/dev/null
# origin役のbareリポジトリと、そのクローンのひな形。作業ツリーの内容を写し、接続先を偽のIDにする。
temp_git() { # temp_git <ディレクトリ> <gitの引数...>
  git -C "$1" -c user.name=verify -c user.email=verify@example.test -c commit.gpgsign=false -c core.hooksPath=/dev/null "${@:2}"
}
git init -q --bare -b main "$work/template/origin.git"
git clone -q "$work/template/origin.git" "$work/template/clone" 2>/dev/null
mkdir -p "$work/template/clone/supabase" "$work/template/clone/.github" 
git ls-files -z --cached --others --exclude-standard -- recovery | xargs -0 cp --parents -t "$work/template/clone"
cp -r .github/workflows "$work/template/clone/.github/"
cp .gitignore "$work/template/clone/"
python3 - "$prod_ref" "$preview_ref" supabase/config.toml "$work/template/clone/supabase/config.toml" <<'PY'
import sys, tomllib
production, preview, source, destination = sys.argv[1:5]
text = open(source, encoding="utf-8").read()
remotes = tomllib.loads(text)["remotes"]
text = text.replace(remotes["production"]["project_id"], production).replace(remotes["preview"]["project_id"], preview)
open(destination, "w", encoding="utf-8").write(text)
PY
# 復元の準備(prepare-restore.py)が読む取得の版のmigrationと、Workerのディレクトリ(中身は使わない)。
mkdir -p "$work/template/clone/supabase/migrations" "$work/template/clone/apps/account-deletion-log"
echo 'select 1;' >"$work/template/clone/supabase/migrations/20260101000000_verify_tools.sql"
: >"$work/template/clone/apps/account-deletion-log/.gitkeep"
temp_git "$work/template/clone" checkout -q -b main 2>/dev/null || true
temp_git "$work/template/clone" add -A
temp_git "$work/template/clone" commit -qm "template"
temp_git "$work/template/clone" push -q -u origin main

# 偽のawsとageが返すバックアップ(取得の記録と、空のデータ)。
backup_names=(20261205T000000Z-scheduled.tar.gz.age 20261206T000000Z-scheduled.tar.gz.age)
mkdir "$work/template/backup"
jq -n --arg commit "$(git -C "$work/template/clone" rev-parse HEAD)" \
  '{format: 1, commit: $commit, migration_versions: ["20260101000000"], taken_at: "2026-12-06T00:00:00Z", kind: "scheduled",
    row_counts: {"\"auth\".\"users\"": 3}}' >"$work/template/backup/manifest.json"
: >"$work/template/backup/data.sql"
tar -czf "$work/template/backup.tar.gz" -C "$work/template/backup" manifest.json data.sql
deleted_users=(d0000000-0000-4000-8000-000000000001 d0000000-0000-4000-8000-000000000002)

# HTTPのスタブ。
http_port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')
mkdir "$work/scene"
: >"$work/http.log"
python3 "$tests_dir/http-stub.py" "$http_port" "$work/scene" "$work/http.log" &
stub_pid=$!

origin=$work/origin.git
clone=$work/clone
state_file=$clone/.recovery-work/state
calls_log=$work/calls.jsonl
scene_number=0
scene_name=""

# 場面の記録(偽物が受けた呼び出し、画面、作業ディレクトリ、HOME)を、秘密の値の検査のために残す。
keep_records() {
  local destination=$work/records/$scene_number
  [[ -d $clone ]] || return 0
  mkdir -p "$destination"
  [[ -f $calls_log ]] && cp "$calls_log" "$destination/calls.jsonl"
  [[ -f $work/screen.txt ]] && cp "$work/screen.txt" "$destination/screen.txt"
  [[ -d $clone/.recovery-work ]] && cp -r "$clone/.recovery-work" "$destination/recovery-work"
  cp -r "$work/home" "$destination/home"
}

# scene <名前>: 新しい場面を始める。クローン、origin、HOME、偽物の状態と記録を初めの状態にする。
# 名前が実行の対象でなければ1を返す。
scene() {
  scene_name=$1
  if [[ -n $only && ! $scene_name =~ $only ]]; then return 1; fi
  close_session
  keep_records
  scene_number=$((scene_number + 1))
  rm -rf "$origin" "$clone" "$work/home" "$work/gh" "$work/scene"/* "$calls_log" "$work/screen.txt"
  cp -r "$work/template/origin.git" "$origin"
  cp -r "$work/template/clone" "$clone"
  temp_git "$clone" remote set-url origin "$origin"
  mkdir "$work/home" "$work/gh"
  : >"$calls_log"
  : >"$work/http.log"
  echo '{}' >"$work/scene/http.json"
  jq -n '{BACKUP_R2_ENDPOINT: "https://verify-tools-r2.example.test", BACKUP_R2_BUCKET: "aims-backup",
    GOOGLE_OAUTH_PROD_CLIENT_ID: "verify-tools.apps.googleusercontent.com"}' >"$work/gh/vars.json"
  echo '[]' >"$work/gh/runs.json"
  jq -n '{dispatch: {}}' >"$work/gh/scene.json"
  # 道具の確かめに答える既定の応答。
  echo "aws-cli/2.33.26 Python/3.13.7 Linux/6.8.0 exe/x86_64.ubuntu.24" >"$work/scene/aws-version"
  # R2の一覧(バックアップ2件、削除ログ2件)と取得。削除ログの一覧は、場面で替える(aws-deletions、aws-deletions-fails)。
  printf 'backups/%s\tbackups/%s\n' "${backup_names[@]}" >"$work/scene/aws-backups"
  printf 'deletions/%s\tdeletions/%s\n' "${deleted_users[@]}" >"$work/scene/aws-deletions"
  cp "$work/template/backup.tar.gz" "$work/scene/backup.tar.gz"
  cat >"$work/scene/aws.handler" <<'HANDLER'
case "$*" in
  --version) cat "$VT_SCENE/aws-version" ;;
  *--generate-cli-skeleton*) [[ ! -e $VT_SCENE/aws-skeleton-fails ]] || exit 252 ;;
  *list-objects-v2*"--prefix backups/"*) cat "$VT_SCENE/aws-backups" ;;
  *list-objects-v2*"--prefix deletions/"*)
    [[ ! -e $VT_SCENE/aws-deletions-fails ]] || exit 254
    cat "$VT_SCENE/aws-deletions"
    ;;
  *get-object*) cp "$VT_SCENE/backup.tar.gz" "${@: -1}" ;;
esac
HANDLER
  # 復号は、展開できる取得をそのまま返す。
  echo 'case "$*" in --version) echo v1.2.1 ;; *-d*) cat "$VT_SCENE/backup.tar.gz" ;; esac' >"$work/scene/age.handler"
  echo '[[ $* != --version ]] || echo 3.1.0' >"$work/scene/supabase.handler"
  echo '[[ $1 != port ]] || echo "5432/tcp -> 127.0.0.1:55422"' >"$work/scene/docker.handler"
  : >"$work/scene/npx.stdin"
  # 使い捨てのDB: 書き込みを確かめる1行の表と、空のプロジェクトとして読まれる表(利用者、セッション、同期世代、Vault)。
  scratch_psql -q -c "set client_min_messages = warning" -c "drop schema if exists auth cascade" \
    -c "drop table if exists public.verify_tools_rows" \
    -c "create schema auth" -c "create table auth.users (id uuid primary key)" \
    -c "create table auth.sessions (id uuid primary key)" -c "create table auth.refresh_tokens (id bigint primary key)" \
    -c "drop table if exists public.sync_generation" \
    -c "create table public.sync_generation (id boolean primary key default true, generation uuid not null, created_at timestamptz not null default now())" \
    -c "drop schema if exists vault cascade" -c "create schema vault" \
    -c "create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text)" \
    -c "create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets" \
    -c "create function vault.create_secret(new_secret text, new_name text) returns uuid language sql as 'insert into vault.secrets (name, secret) values (new_name, new_secret) returning id'" \
    -c "create table public.verify_tools_rows (id integer primary key, value text not null)" \
    -c "insert into public.verify_tools_rows values (1, 'before')" >/dev/null
  echo "== $scene_name"
}

# ---- 擬似端末のセッション ----
run_status="" run_output="" run_unsent="" run_last=""

open_session() {
  rm -f "$work/request" "$work/response"
  mkfifo "$work/request" "$work/response"
  # GIT_PAGER: 擬似端末(TERM=dumb)では、gitのページャーがキーの入力を待って止まるため、使わない。
  env -i HOME="$work/home" PATH="$tests_dir/fakes:$python_dir:/usr/local/bin:/usr/bin:/bin" LANG=C.UTF-8 GIT_PAGER=cat \
    VT_LOG="$calls_log" VT_SCENE="$work/scene" VT_MARKERS="$work/markers" VT_GH="$work/gh" VT_ORIGIN="$origin" \
    VT_REAL_PSQL="$real_psql" VT_REAL_CURL="$real_curl" VT_HTTP_PORT="$http_port" VT_DATABASE_URL="$scratch_url" \
    python3 "$tests_dir/pty-session.py" "$clone" "$work/request" "$work/response" "$work/screen.txt" &
  session_pid=$!
  exec 7>"$work/request" 8<"$work/response"
  run 'source recovery/scripts/shell.sh'
}

close_session() {
  [[ -n $session_pid ]] || return 0
  echo '{"end": true}' >&7
  local response=""
  IFS= read -r response <&8 || true
  if [[ -n $response ]]; then
    check "$scene_name: 操作が読まずに残した入力を、シェルがコマンドとして読んでいない" 0 "$(jq -r .stray <<<"$response")"
  fi
  exec 7>&- 8<&-
  wait "$session_pid" 2>/dev/null || true
  session_pid=""
}

# send_request <要求のJSON>: 操作を1つ送り、結果を run_status(終了状態)、run_output(画面の出力)、run_last(最後の行)に入れる。
send_request() {
  local response=""
  echo "$1" >&7
  if ! IFS= read -r response <&8; then
    echo "FAIL $scene_name: 擬似端末のセッションが終わりました($1)" >&2
    failures=$((failures + 1))
    run_status=none run_output="" run_unsent=0 run_last=""
    session_pid=""
    return 0
  fi
  run_status=$(jq -r '.status // "時間切れ"' <<<"$response")
  run_output=$(jq -r .output <<<"$response")
  run_unsent=$(jq -r .unsent <<<"$response")
  run_last=$(sed '/^[[:space:]]*$/d' <<<"$run_output" | tail -n 1)
  if [[ $(jq -r .stray <<<"$response") != 0 ]]; then
    echo "FAIL $scene_name: 前の操作が読まずに残した入力を、シェルがコマンドとして読みました($1 の前)" >&2
    failures=$((failures + 1))
  fi
}

# run <コマンドの1行> [入力の行...]: 入力は、操作が待っている時に1行ずつ送る。
run() {
  send_request "$(jq -cn --arg run "$1" '{run: $run, inputs: $ARGS.positional}' --args -- "${@:2}")"
}

# run_pasted <コマンドの1行> <入力の行...>: 入力を1回の書き込みでまとめて送る(貼り付け)。
run_pasted() {
  send_request "$(jq -cn --arg run "$1" '{run: $run, inputs: $ARGS.positional, paste: true}' --args -- "${@:2}")"
}

# run_briefly <コマンドの1行>: 入力を待たない操作。待っていれば、短い時間切れで気付く。
run_briefly() {
  send_request "$(jq -cn --arg run "$1" '{run: $run, inputs: [], timeout: 20}')"
}

# 操作の合否。最後の行がOKで終了0か、NGで終了0以外であること。渡した入力が全て読まれたこと。
expect_ok() { # expect_ok <名前>
  check "$scene_name: $1: 最後の行がOKで、終了状態が0、入力は全て読まれた" "OK:0:0" "${run_last:0:2}:$run_status:$run_unsent"
  if [[ ${run_last:0:2} != OK ]]; then printf '%s\n' "$run_output" | tail -n 15 >&2; fi
}
expect_ng() { # expect_ng <名前>
  check "$scene_name: $1: 最後の行がNGで、終了状態が0でない" "NG:true" \
    "${run_last:0:2}:$([[ $run_status =~ ^[0-9]+$ && $run_status -ne 0 ]] && echo true || echo false)"
  if [[ ${run_last:0:2} != NG ]]; then printf '%s\n' "$run_output" | tail -n 15 >&2; fi
}

# ---- 偽物の状態と記録 ----
# set_http <ホストの種類(prod|new|<ホスト名>)> <応答の種類>
set_http() {
  local host=$1
  case $host in
    prod) host=$prod_ref.supabase.co ;;
    new) host=$new_ref.supabase.co ;;
  esac
  jq --arg host "$host" --arg kind "$2" '.[$host] = $kind' "$work/scene/http.json" >"$work/scene/http.json.new"
  mv "$work/scene/http.json.new" "$work/scene/http.json"
}

# calls <jqの条件>: 偽物が受けた呼び出しのうち、条件に合うものの数。
calls() {
  jq -s "[.[] | select($1)] | length" "$calls_log"
}
# 偽のghの呼び出しの数。サブコマンドの2語と、引数に含まれる語で数える。
gh_calls() { # gh_calls <1語目> <2語目> [引数に含まれる語]
  jq -s --arg first "$1" --arg second "$2" --arg word "${3:-}" \
    '[.[] | select(.name == "gh" and .args[0] == $first and .args[1] == $second and ($word == "" or (.args | index($word) != null)))] | length' "$calls_log"
}
gh_scene() { # gh_scene [jqのオプション...] <jqの式>: 偽のghの場面の指定を書き換える。
  jq "$@" "$work/gh/scene.json" >"$work/gh/scene.json.new"
  mv "$work/gh/scene.json.new" "$work/gh/scene.json"
}
# add_run <ワークフローのファイル> <イベント> <状態> <結論> <作成の時刻(今からの秒)> <コミット> <記録の文> [照会の回数]
add_run() {
  local created
  created=$(date -u -d "@$(($(date +%s) + $5))" +%Y-%m-%dT%H:%M:%SZ)
  jq --arg file "$1" --arg event "$2" --arg status "$3" --arg conclusion "$4" --arg created "$created" --arg sha "$6" \
    --arg log "$7" --argjson polls "${8:-0}" \
    '. + [{databaseId: ((map(.databaseId) | max // 47000000000) + 1),
      workflowFile: $file, workflowName: (if $file == "cd.yml" then "CD" else "Backup" end),
      name: (if $file == "cd.yml" then "CD" else "Backup" end), displayTitle: "run", event: $event, headBranch: "main", headSha: $sha,
      status: $status, conclusion: (if $status == "completed" then $conclusion else "" end), outcome: $conclusion,
      createdAt: $created, startedAt: $created, updatedAt: $created, polls: $polls, log: $log,
      url: "https://github.com/example/aims/actions/runs/0"}]' "$work/gh/runs.json" >"$work/gh/runs.json.new"
  mv "$work/gh/runs.json.new" "$work/gh/runs.json"
}
origin_main() { git --git-dir "$origin" rev-parse refs/heads/main; }

# psqlの包みが受けた呼び出しのうち、最後のもの。
last_psql() { # last_psql <jqの式>
  jq -rs "[.[] | select(.name == \"psql\")] | last | $1" "$calls_log"
}
row_value() { scratch_psql -c "select value from public.verify_tools_rows where id = 1"; }

state_has() { grep -c "^$1=" "$state_file" 2>/dev/null || true; }

# enter_prod [公開キー]: 本番の値(公開キー、接続文字列、DBのパスワード)を入れる。
enter_prod() {
  run 'recovery input prod' "${1:-$publishable_key}" "$prod_connection" "$db_password"
  expect_ok "本番の値の入力"
}

# ---- 手順書の操作と、操作の一覧 ----
if scene "手順書の recovery <操作> は全て一覧にあり、一覧の操作は全て手順書(procedures/)で呼ばれている"; then
  open_session
  run 'recovery --list'
  check "$scene_name: 一覧は終了0" 0 "$run_status"
  printf '%s\n' "$run_output" >"$work/operations.txt"
  check "$scene_name: 文書と一覧の食い違い" "" "$(python3 - "$repo_root" "$work/operations.txt" <<'PY'
import pathlib, re, subprocess, sys

root = pathlib.Path(sys.argv[1])
listed = {" ".join(line.split()) for line in pathlib.Path(sys.argv[2]).read_text().split("\n") if line.strip()}
names = subprocess.run(["git", "-C", str(root), "ls-files", "--cached", "--others", "--exclude-standard", "--", "recovery"],
                       capture_output=True, text=True, check=True).stdout.split("\n")
findings, called = [], set()
for name in names:
    if not name.endswith(".md"):
        continue
    text = (root / name).read_text(encoding="utf-8")
    # コードとして書かれた操作: 逆引用符の中と、コードの段落の行。1回の貼り付け(A && recovery B)は、&& で区切って数える。
    codes = re.findall(r"`([^`\n]+)`", text) + re.findall(r"(?m)^\s*(recovery [^`\n]+)$", text)
    forms = [part.strip()[len("recovery "):] for code in codes for part in code.split("&&") if part.strip().startswith("recovery ")]
    for form in forms:
        words = form.split()
        if not words or words[0].startswith("<") or words[0] == "--list":
            continue
        operation, with_first = words[0], " ".join(words[:2])
        if with_first in listed:
            form_called = with_first
        elif operation in listed:
            form_called = operation
        else:
            findings.append(f"{name}: 一覧に無い操作: recovery {with_first}")
            continue
        if name.startswith("recovery/procedures/"):
            called.add(form_called)
for entry in sorted(listed - called):
    findings.append(f"手順書(procedures/)で呼ばれていない操作: recovery {entry}")
print("\n".join(sorted(set(findings))))
PY
)"
fi

# ---- 入力 ----
if scene "入力: 3つの値を1回の書き込みでまとめて貼ると、順に受け付け、秘密を画面と引数に出さない"; then
  printf '%s' "$db_password" >"$work/scene/psql-password"
  echo auth >"$work/scene/psql-mode"
  open_session
  run_pasted 'recovery input prod' "$publishable_key" "$prod_connection" "$db_password"
  expect_ok "まとめて貼った入力"
  check "$scene_name: psqlが受けたPGPASSWORDが、入力と完全に同じ" "$(sha_of "$db_password")" "$(last_psql .pgpassword_sha)"
  target=$(last_psql '.args | map(select(test("^postgres(ql)?://"))) | first')
  check_contains "$scene_name: psqlの引数の接続先に sslmode=require がある" "sslmode=require" "$target"
  check "$scene_name: psqlの引数の接続先にパスワードが無い(ユーザー名の直後が@)" "postgresql://postgres.$prod_ref@" "${target%%@*}@"
  check_lacks "$scene_name: 画面に接続文字列の全体が出ない" "$prod_connection" "$run_output"
  check_lacks "$scene_name: 画面にDBのパスワードが出ない" "$db_password" "$run_output"
  check_contains "$scene_name: 画面にユーザー名が出る" "postgres.$prod_ref" "$run_output"
  check_contains "$scene_name: 画面にホストが出る" "$pooler_host" "$run_output"
  check "$scene_name: 作業ディレクトリの権限" 700 "$(stat -c %a "$clone/.recovery-work")"
  check "$scene_name: 作業データが、クローンの変更として現れない" "" "$(git -C "$clone" status --porcelain)"
fi

if scene "入力: 前後の空白、NBSP、全角空白、貼り付けの制御列を除き、DBのパスワードはそのまま渡す"; then
  printf '%s' "$db_password" >"$work/scene/psql-password"
  echo auth >"$work/scene/psql-mode"
  open_session
  run 'recovery input prod' "$publishable_key "$' ' $'\e[200~　'"$prod_connection"$'　\e[201~' "$db_password"
  expect_ok "見えない文字を含む入力"
  check "$scene_name: psqlが受けたPGPASSWORDが、空白を含めて入力と同じ" "$(sha_of "$db_password")" "$(last_psql .pgpassword_sha)"
fi

if scene "入力: 誤った接続文字列は、その値だけを尋ね直し、入力した値を表示しない"; then
  for wrong in "$(connection_of "$other_ref")" \
    "postgresql://postgres.$prod_ref:$embedded_password@$pooler_host:5432/postgres" \
    "postgresql://postgres.$prod_ref@$pooler_host:6543/postgres" \
    "postgresql://postgres@db.$prod_ref.supabase.co:5432/postgres"; do
    close_session
    open_session
    # 公開キーを尋ね直すと、後の入力がずれて受け付けられない。
    run 'recovery input prod' "$publishable_key" "$wrong" "$prod_connection" "$db_password"
    expect_ok "誤った接続文字列(${wrong:13:28}…)の後に正しい値"
    check_contains "$scene_name: 受け付けられない値を尋ね直している" "受け付けられません" "$run_output"
    check_lacks "$scene_name: 拒否の表示に、入力した値が無い" "$wrong" "$run_output"
    check_lacks "$scene_name: 拒否の表示に、混じったパスワードが無い" "$embedded_password" "$run_output"
  done
fi

if scene "入力: 新しいプロジェクトは、本番とプレビューのIDを拒否し、別のIDを受け付ける"; then
  open_session
  enter_prod
  # 本番かプレビューのIDを受け付けると、後の入力がずれて、読まれない入力が残る。
  run 'recovery input new' "$other_publishable_key" "$prod_connection" "$(connection_of "$preview_ref")" "$new_connection" "$new_db_password"
  expect_ok "本番、プレビュー、別のIDの順の接続文字列"
  run 'recovery refs'
  check_contains "$scene_name: refsが、新しいプロジェクトとして別のIDを示す" "新しいプロジェクト: $new_ref" "$run_output"
fi

if scene "入力: DBのパスワードの認証の失敗は、パスワードだけを尋ね直す"; then
  printf '%s' "$db_password" >"$work/scene/psql-password"
  echo auth >"$work/scene/psql-mode"
  open_session
  run 'recovery input prod' "$publishable_key" "$prod_connection" "verify-tools-wrong-password" "$db_password"
  expect_ok "誤ったパスワードの後に正しいパスワード"
fi

if scene "入力: 済んでいる値は尋ねない"; then
  open_session
  enter_prod
  run_briefly 'recovery input prod'
  expect_ok "2回目の入力"
fi

# ---- 認証の入口の停止 ----
if scene "認証の入口: 同じキーで稼働を確かめた後に公開キーが拒否されると、止まったと判定する"; then
  open_session
  enter_prod
  set_http prod stop
  run 'recovery stopped'
  expect_ok "Data APIの停止(認証の入口は200)"
  set_http prod keyrejected
  run 'recovery auth-stopped'
  expect_ok "公開キーの拒否"
fi

if scene "認証の入口: 稼働を確かめた記録が無ければ、公開キーの拒否を止まったと判定しない"; then
  open_session
  enter_prod
  set_http prod stop
  run 'recovery auth-stopped'
  expect_ng "稼働の記録が無く、認証の入口が200"
  check "$scene_name: 200なら、認証を止めた時刻を記録しない" 0 "$(state_has AUTH_STOPPED_AT)"
  set_http prod keyrejected
  run 'recovery auth-stopped'
  expect_ng "稼働の記録が無い"
  check_contains "$scene_name: 画面の確かめ(一覧が空)を示す" "一覧が空" "$run_output"
  check "$scene_name: 公開キーの拒否を見た時刻を記録する" 1 "$(state_has AUTH_STOPPED_AT)"
fi

if scene "認証の入口: 再開を試みると認証を止めた時刻の記録を外し、止め直した後の公開キーの拒否で新しい時刻を記録する"; then
  open_session
  enter_prod
  set_http prod keyrejected
  run 'recovery stopped' yes
  expect_ok "画面の確かめ(yes)での停止の記録"
  run 'recovery auth-stopped'
  first_time=$(sed -n 's/^AUTH_STOPPED_AT=//p' "$state_file")
  run 'recovery resumed'
  check "$scene_name: 再開の後、認証を止めた時刻の記録が無い" "true:0" "$([[ -n $first_time ]] && echo true || echo false):$(state_has AUTH_STOPPED_AT)"
  run 'recovery stopped' yes
  expect_ok "止め直した後の停止の記録"
  run 'recovery auth-stopped'
  second_time=$(sed -n 's/^AUTH_STOPPED_AT=//p' "$state_file")
  check "$scene_name: 新しい時刻を記録する" true "$([[ -n $second_time && $second_time != "$first_time" ]] && echo true || echo false)"
fi

if scene "認証の入口: シェルを失った後は、記録したキーと同じキーの時だけ判定する"; then
  open_session
  enter_prod
  set_http prod stop
  run 'recovery stopped'
  expect_ok "Data APIの停止(認証の入口は200)"
  set_http prod keyrejected
  close_session
  open_session
  enter_prod "$other_publishable_key"
  run 'recovery auth-stopped'
  expect_ng "記録したキーと違うキー"
  close_session
  open_session
  enter_prod
  run 'recovery auth-stopped'
  expect_ok "記録したキーと同じキー"
fi

if scene "認証の入口: 200のままなら、止まったと判定しない"; then
  open_session
  enter_prod
  set_http prod stop
  run 'recovery stopped'
  expect_ok "Data APIの停止(認証の入口は200)"
  run 'recovery auth-stopped'
  expect_ng "認証の入口が200のまま"
fi

# ---- 再開 ----
sleep_calls() { calls '.name == "sleep"'; }
if scene "再開: 1回目が停止の応答で、60秒後の2回目が稼働なら合格する"; then
  open_session
  enter_prod
  set_http prod stop
  jq -n --arg host "$prod_ref.supabase.co" '{($host): "running"}' >"$work/scene/http-after-sleep.json"
  echo 'cp "$VT_SCENE/http-after-sleep.json" "$VT_SCENE/http.json"' >"$work/scene/sleep.handler"
  run 'recovery resumed'
  expect_ok "やり直しで稼働"
  check "$scene_name: 待ちは60秒の1回" '[["60"]]' "$(jq -cs '[.[] | select(.name == "sleep") | .args]' "$calls_log")"
fi

if scene "再開: 停止の応答のままなら、1回だけやり直して不合格にする"; then
  open_session
  enter_prod
  set_http prod stop
  : >"$work/http.log"
  run 'recovery resumed'
  expect_ng "停止の応答のまま"
  check "$scene_name: 待ちは1回" 1 "$(sleep_calls)"
  check "$scene_name: 判定は2回だけ(要求は4件ずつ)" 8 "$(jq -s --arg host "$prod_ref.supabase.co" '[.[] | select(.host == $host)] | length' "$work/http.log")"
fi

if scene "再開: 公開キーが拒否されていれば、キーの作り直しを示す"; then
  open_session
  enter_prod
  set_http prod keyrejected
  run 'recovery resumed'
  expect_ng "公開キーの拒否"
  check_contains "$scene_name: 公開キーの作り直しを示す" "作り直" "$run_last"
fi

# ---- 状態ファイルを実行しない、呼び出し元のシェルを変えない ----
if scene "状態ファイルにコマンドの形の行があっても、実行せずに読む"; then
  open_session
  run 'recovery refs'
  expect_ok "状態を作る"
  printf '%s\n' "X=\$(touch $work/executed-substitution)" "Y=a; touch $work/executed-statement" >>"$state_file"
  run 'recovery refs'
  expect_ok "行を足した後"
  check "$scene_name: 目印のファイルができない" "無い:無い" \
    "$([[ -e $work/executed-substitution ]] && echo ある || echo 無い):$([[ -e $work/executed-statement ]] && echo ある || echo 無い)"
fi

if scene "操作がNGでも、シェルは終わらず、呼び出し元の errexit と nounset を変えない"; then
  open_session
  run 'recovery no-such-operation'
  expect_ng "知らない操作"
  run 'echo "flags=[$-]"'
  check "$scene_name: errexit と nounset が有効になっていない" "" "$(sed -n 's/^flags=\[\(.*\)\]$/\1/p' <<<"$run_output" | tr -cd 'eu')"
  run 'recovery refs'
  expect_ok "NGの後の操作"
fi

# enter_new: 新しいプロジェクトの値(公開キー、接続文字列、DBのパスワード)を入れる。
enter_new() {
  run 'recovery input new' "$other_publishable_key" "${1:-$new_connection}" "$new_db_password"
  expect_ok "新しいプロジェクトの値の入力"
}
# push_commit <パス>: origin役のmainへ、そのファイルを変えるコミットを足す(修正のPRのマージの代わり)。
push_commit() {
  rm -rf "$work/pusher"
  git clone -q "$origin" "$work/pusher"
  mkdir -p "$(dirname "$work/pusher/$1")"
  echo "-- $scene_number $RANDOM" >>"$work/pusher/$1"
  temp_git "$work/pusher" add -A
  temp_git "$work/pusher" commit -qm "change $1"
  temp_git "$work/pusher" push -q origin main
}
main_ref() { git --git-dir "$origin" show main:supabase/config.toml | python3 "$repo_root/$project_ref" production /dev/stdin; }

# ---- 停止の記録と保全 ----
backup_dispatches() { gh_calls workflow run backup.yml; }
backup_name() { grep -oE '[0-9]{8}T[0-9]{6}Z-scheduled\.tar\.gz\.age' <<<"$run_output" | tail -n 1; }
# begin_stopped: 本番の値を入れ、Data APIの停止を記録する(認証の入口は200)。
begin_stopped() {
  gh_scene '.dispatch["backup.yml"] = {outcome: "success", log: "保管しました: backups/{name}(123 バイト)"}'
  open_session
  enter_prod
  set_http prod stop
  run 'recovery stopped'
  expect_ok "Data APIの停止"
}
take_backup() { # take_backup <名前>
  run 'recovery backup'
  expect_ok "$1"
}
# 認証の入口を止め(公開キーの拒否)、その後の保全を取る。
stop_auth_and_backup() {
  set_http prod keyrejected
  run 'recovery auth-stopped'
  expect_ok "認証の入口の停止"
  take_backup "認証を止めた後の保全"
}

if scene "保全: 停止の後の保全は1回だけ起動し、再実行では同じ取得を示す"; then
  begin_stopped
  take_backup "1回目の保全"
  first_name=$(backup_name)
  run 'recovery stopped'
  expect_ok "2回目の停止の確かめ"
  take_backup "2回目の保全"
  check "$scene_name: Backupの起動は1回" 1 "$(backup_dispatches)"
  check_contains "$scene_name: 起動はmainを明示する" "--ref main" \
    "$(jq -rs '[.[] | select(.name == "gh" and .args[0:2] == ["workflow", "run"]) | .args | join(" ")] | join("\n")' "$calls_log")"
  check "$scene_name: 2回目は、1回目と同じ保管の名前を示す" "true:$first_name" "$([[ -n $first_name ]] && echo true || echo false):$(backup_name)"
fi

if scene "保全: 認証の入口を止めた後は、止める前の取得を使わずに取り直し、その後は使い回す"; then
  begin_stopped
  take_backup "認証を止める前の保全"
  stop_auth_and_backup
  take_backup "認証を止めた後の2回目の保全"
  check "$scene_name: Backupの起動は計2回" 2 "$(backup_dispatches)"
fi

if scene "保全: 稼働の応答を見ると停止の記録を外し、止め直した後は取り直す"; then
  begin_stopped
  take_backup "停止の後の保全"
  set_http prod running
  run 'recovery stopped'
  expect_ng "稼働の応答"
  run 'recovery backup'
  expect_ng "停止の記録が無い間の保全"
  check "$scene_name: 停止の記録が無い間は起動しない" 1 "$(backup_dispatches)"
  set_http prod stop
  run 'recovery stopped'
  expect_ok "止め直した後の停止の確かめ"
  take_backup "止め直した後の保全"
  check "$scene_name: 止め直した後は、起動が1回増える" 2 "$(backup_dispatches)"
fi

if scene "保全: 停止の記録が無く公開キーが拒否されている時、画面の確かめがyesでなければ記録せず、保全を起動しない"; then
  open_session
  enter_prod
  set_http prod keyrejected
  run 'recovery stopped' no
  expect_ng "画面の確かめがyesでない"
  check_contains "$scene_name: 画面の経路を示す" "Integrations > Data API" "$run_output"
  run 'recovery backup'
  expect_ng "停止の記録が無い保全"
  check "$scene_name: Backupを起動しない" 0 "$(backup_dispatches)"
fi

if scene "保全: 再開を試みた後は、公開キーが無いまま止め直しても、再開の前の取得を使わない"; then
  begin_stopped
  take_backup "認証を止める前の保全"
  stop_auth_and_backup
  run 'recovery resumed'
  run 'recovery stopped' yes
  expect_ok "画面の確かめ(yes)での停止の記録"
  take_backup "止め直した後の保全"
  check "$scene_name: Backupの起動は計3回" 3 "$(backup_dispatches)"
fi

if scene "保全: 稼働の記録が無いまま公開キーの拒否を見た後は、その前の取得を使わずに取り直す"; then
  gh_scene '.dispatch["backup.yml"] = {outcome: "success", log: "保管しました: backups/{name}(123 バイト)"}'
  open_session
  enter_prod
  set_http prod keyrejected
  run 'recovery stopped' yes
  expect_ok "画面の確かめ(yes)での停止の記録"
  take_backup "公開キーの拒否を見る前の保全"
  run 'recovery auth-stopped'
  expect_ng "稼働の記録が無い認証の入口の確かめ"
  take_backup "公開キーの拒否を見た後の保全"
  check "$scene_name: Backupの起動は計2回" 2 "$(backup_dispatches)"
fi

running_backup_name=20261206T010203Z-scheduled.tar.gz.age
if scene "保全: 停止の後に始まった実行中の手動のBackupがあれば、起動せずにその終了を待つ"; then
  begin_stopped
  add_run backup.yml workflow_dispatch in_progress success 2 "$(origin_main)" "保管しました: backups/$running_backup_name(123 バイト)" 3
  take_backup "実行中のBackupを待つ保全"
  check "$scene_name: Backupを起動しない" 0 "$(backup_dispatches)"
  check_contains "$scene_name: 待った実行の保管の名前を示す" "$running_backup_name" "$run_output"
fi

if scene "保全: 停止の始まりより前に始まった実行中の手動のBackupは使わず、新しく起動する"; then
  begin_stopped
  add_run backup.yml workflow_dispatch in_progress success -3600 "$(origin_main)" "保管しました: backups/$running_backup_name(123 バイト)" 3
  take_backup "停止の前からの実行がある時の保全"
  check "$scene_name: Backupを1回起動する" 1 "$(backup_dispatches)"
  check_lacks "$scene_name: 停止の前からの実行の保管の名前を示さない" "$running_backup_name" "$run_output"
fi

if scene "保全: Backupの実行が失敗で終わると、保全の名前を記録しない"; then
  begin_stopped
  gh_scene '.dispatch["backup.yml"].outcome = "failure"'
  run 'recovery backup'
  expect_ng "失敗したBackup"
  check "$scene_name: 状態に保全の名前が無い" 0 "$(state_has BACKUP_NAME)"
fi

if scene "保全: 停止の応答でもDBに接続できなければ、停止として記録せず、yesも求めず、保全を起動しない"; then
  open_session
  enter_prod
  set_http prod stop
  echo unreachable >"$work/scene/psql-mode"
  run_briefly 'recovery stopped'
  expect_ng "DBに接続できない停止の確かめ"
  check_lacks "$scene_name: 画面の確かめ(yes)を求めない" "yes" "$run_output"
  run 'recovery backup'
  expect_ng "停止の記録が無い保全"
  check "$scene_name: Backupを起動しない" 0 "$(backup_dispatches)"
fi

# ---- CDの記録の判定 ----
stopped_api=$'Remote API config has 3 differences config push cannot write\nthe Data API is disabled on the project'
cd_log() { # cd_log <反映先のID。空なら行を出さない> <上書きの行を出すか(yes|no)> <APIの行>
  [[ -z $1 ]] || echo "本番のプロジェクト: $1"
  [[ $2 != yes ]] || echo 'Loading config override: [remotes.production]'
  echo "$3"
}
# add_cd_run <結論> <記録の文> [コミット]: 停止の後に、mainの先頭(か指定のコミット)で動いたCDの実行を足す。
add_cd_run() {
  add_run cd.yml push completed "$1" 2 "${3:-$(origin_main)}" "$2"
}
cd_dispatches() { gh_calls workflow run cd.yml; }

if scene "CD(停止中): 反映先が本番で、本番の上書きが当たり、Data APIが無効のままなら合格する"; then
  begin_stopped
  add_cd_run success "$(cd_log "$prod_ref" yes "$stopped_api")"
  run 'recovery cd stopped'
  expect_ok "停止中のCDの判定"
fi

if scene "CD(停止中): APIの設定を更新する記録なら不合格にし、直ちに画面でオフにする案内を出す"; then
  begin_stopped
  add_cd_run success "$(cd_log "$prod_ref" yes 'Would update API service with:')"
  run 'recovery cd stopped'
  expect_ng "APIを更新する記録"
  check_contains "$scene_name: 直ちに画面でオフにする案内" "直ちに画面でオフ" "$run_last"
fi

if scene "CD(停止中): 本番の上書きの行が無ければ不合格にする"; then
  begin_stopped
  add_cd_run success "$(cd_log "$prod_ref" no "$stopped_api")"
  run 'recovery cd stopped'
  expect_ng "上書きの行が無い記録"
fi

if scene "CD(停止中): mainの先頭の実行が失敗なら不合格にして --dispatch を示し、--dispatch は1回だけmainで起動する"; then
  begin_stopped
  add_cd_run failure "$(cd_log "$prod_ref" yes "$stopped_api")"
  run 'recovery cd stopped'
  expect_ng "失敗したCD"
  check_contains "$scene_name: --dispatch を示す" "--dispatch" "$run_last"
  gh_scene --arg log "$(cd_log '{production}' yes "$stopped_api")" '.dispatch["cd.yml"] = {outcome: "success", log: $log}'
  run 'recovery cd stopped --dispatch'
  expect_ok "1回目の --dispatch"
  run 'recovery cd stopped --dispatch'
  check "$scene_name: CDの起動は1回" 1 "$(cd_dispatches)"
  check_contains "$scene_name: 起動はmainを明示する" "--ref main" \
    "$(jq -rs '[.[] | select(.name == "gh" and .args[0:2] == ["workflow", "run"]) | .args | join(" ")] | join("\n")' "$calls_log")"
fi

if scene "CD(停止中): --dispatch は、起動に成功した直後に起動済みを記録し、起動か一覧の失敗の後はやり直せて、一覧に出ない時は起動し直さない"; then
  begin_stopped
  add_cd_run failure "$(cd_log "$prod_ref" yes "$stopped_api")"
  dispatched() { grep '^CD_DISPATCHED=' <<<"$(jq -r '.[-1]' "$work/gh/$1")" || true; }
  gh_scene '.dispatchListFails = true'
  run 'recovery cd stopped --dispatch'
  expect_ng "起動の前の一覧の失敗"
  check "$scene_name: 一覧の失敗では、起動せず、起動済みを記録しない" "0:0" "$(cd_dispatches):$(state_has CD_DISPATCHED)"
  gh_scene '.dispatchListFails = false | .dispatch["cd.yml"] = {fail: true}'
  run 'recovery cd stopped --dispatch'
  expect_ng "起動の失敗"
  check "$scene_name: 起動の失敗では、起動済みを記録しない" "1:0" "$(cd_dispatches):$(state_has CD_DISPATCHED)"
  gh_scene '.dispatch["cd.yml"] = {hidden: true}'
  run 'recovery cd stopped --dispatch'
  expect_ng "起動した実行が一覧に出ない --dispatch"
  check "$scene_name: 失敗の後の --dispatch は起動する" 2 "$(cd_dispatches)"
  check "$scene_name: 起動の呼び出しの時点では、起動済みの記録が無い" "" "$(dispatched dispatch-states.json)"
  check "$scene_name: 起動の後に実行を探す時点で、mainの先頭のコミットを記録している" "CD_DISPATCHED=$(origin_main)" "$(dispatched list-states.json)"
  check "$scene_name: NGの後も、起動済みの記録が残る" 1 "$(state_has CD_DISPATCHED)"
  run 'recovery cd stopped --dispatch'
  expect_ng "記録が残った後の --dispatch"
  check "$scene_name: 起動し直さない" 2 "$(cd_dispatches)"
fi

if scene "CD(停止中): mainの先頭の実行が成功なら、それより前のコミットの失敗を見ない"; then
  begin_stopped
  push_commit supabase/migrations/29990101000001_verify_tools_first.sql
  add_cd_run failure "$(cd_log "$prod_ref" yes "$stopped_api")"
  push_commit supabase/migrations/29990101000002_verify_tools_second.sql
  add_cd_run success "$(cd_log "$prod_ref" yes "$stopped_api")"
  run 'recovery cd stopped'
  expect_ok "先頭の成功と、古い失敗"
fi

if scene "CD(停止中): 停止の後のコミットがCDの対象に触れていなければ、CDを起動せず停止の確かめだけを行う"; then
  begin_stopped
  push_commit apps/web/verify-tools.txt
  run 'recovery cd stopped'
  expect_ok "CDの対象に触れないコミット"
  check "$scene_name: CDを起動しない" 0 "$(cd_dispatches)"
fi

if scene "CD(停止中): 停止の後のコミットがmigrationに触れていて実行が無ければ、不合格にして --dispatch を示す"; then
  begin_stopped
  push_commit supabase/migrations/29990101000001_verify_tools.sql
  run 'recovery cd stopped'
  expect_ng "実行の無いCD"
  check_contains "$scene_name: --dispatch を示す" "--dispatch" "$run_last"
  check "$scene_name: 示すだけで起動しない" 0 "$(cd_dispatches)"
fi

if scene "CD(稼働中): APIの設定が最新なら合格する"; then
  begin_stopped
  add_cd_run success "$(cd_log "$prod_ref" yes 'Remote API config is up to date.')"
  run 'recovery cd running'
  expect_ok "APIの設定が最新"
fi

if scene "CD(稼働中): APIの設定を書けない記録なら不合格にする"; then
  begin_stopped
  add_cd_run success "$(cd_log "$prod_ref" yes "$stopped_api")"
  run 'recovery cd running'
  expect_ng "APIの設定を書けない記録"
fi

if scene "CD(停止中): 反映先のIDが期待と違えば不合格にする"; then
  begin_stopped
  add_cd_run success "$(cd_log "$other_ref" yes "$stopped_api")"
  run 'recovery cd stopped'
  expect_ng "別のIDへの反映"
fi

if scene "CD(停止中): 反映先のIDの行が無ければ不合格にする"; then
  begin_stopped
  add_cd_run success "$(cd_log '' yes "$stopped_api")"
  run 'recovery cd stopped'
  expect_ng "反映先の行が無い記録"
fi

# ---- 切り替え、戻し、中止 ----
change_row="update public.verify_tools_rows set value = 'changed' where id = 1;"
# 書き戻しのSQLと確かめ(check-writeback.sql)を実行したpsqlの、引数の接続先。
writeback_targets() {
  jq -rs '[.[] | select(.name == "psql" and (.args | any(endswith("/check-writeback.sql")))) | .args[] | select(test("^postgres(ql)?://"))] | join("\n")' "$calls_log"
}
state_put() { # state_put <キー> <値>: 済んだ操作の記録を、状態に直接書く(前提を作る)。
  sed -i "/^$1=/d" "$state_file"
  echo "$1=$2" >>"$state_file"
}
# そのIDのプロジェクトへの、読み取り専用でないpsqlの呼び出しの数。
psql_writes() { # psql_writes <ID>
  jq -s --arg user "postgres.$1@" '[.[] | select(.name == "psql" and (.args | any(contains($user)))
    and (.args | index("set default_transaction_read_only = on") == null))] | length' "$calls_log"
}
db_pushes() { # db_pushes <ID>: そのIDのプロジェクトへの supabase db push の数。
  jq -s --arg user "postgres.$1@" \
    '[.[] | select(.name == "supabase" and .args[0:2] == ["db", "push"] and (.args | any(contains($user))))] | length' "$calls_log"
}
callback_of() { echo "https://$1.supabase.co/auth/v1/callback"; }
running_api='Remote API config is up to date.'
# merge_ref <ID> [CDの記録のAPIの行]: 画面でのPRのマージの代わりに、origin役のmainの本番のIDを替えるコミットを足す。
# APIの行を渡すと、そのコミットで動いて成功したCDの実行(反映先はそのID)を置く。
merge_ref() {
  rm -rf "$work/pusher"
  git clone -q "$origin" "$work/pusher"
  sed -i "s/$(main_ref)/$1/" "$work/pusher/supabase/config.toml"
  temp_git "$work/pusher" commit -qam "switch production to $1"
  temp_git "$work/pusher" push -q origin main
  [[ -z ${2-} ]] || add_cd_run success "$(cd_log "$1" yes "$2")"
}
# begin_switch: 本番と新しいプロジェクトの値がある状態にする。
begin_switch() {
  open_session
  enter_prod
  enter_new
}
do_switch() { # do_switch [新しいID]: mainを新しいIDへ切り替え、成功したCDを判定する。
  merge_ref "${1:-$new_ref}" "$running_api"
  run 'recovery cd running'
  expect_ok "切り替えのCDの判定"
}
state_lines() { # state_lines <キー>...: 状態の、そのキーの行(キーの順)。
  local key
  for key; do grep "^$key=" "$state_file" || true; done | tr '\n' ' ' | sed 's/ $//'
}
gh_run_calls() { calls '.name == "gh" and (.args[0] == "run" or .args[0] == "workflow")'; }

if scene "切り替え: mainの本番のIDが新しいプロジェクトなら、cd running の合格の後に本番のIDを替え、最初の旧本番とGoogleのURLを記録する"; then
  begin_switch
  merge_ref "$new_ref" "$running_api"
  before=$(cat "$state_file")
  run 'recovery cd stopped'
  expect_ng "切り替えに cd stopped"
  run 'recovery abort-new'
  expect_ng "mainが新しいプロジェクトのままの中止"
  check "$scene_name: NGでは状態を変えない" "$before" "$(cat "$state_file")"
  run 'recovery cd running'
  check "$scene_name: 最後の行" "OK 本番の接続先が新しいプロジェクト($new_ref)へ切り替わりました(旧本番 $prod_ref)" "$run_last"
  check "$scene_name: 終了状態" 0 "$run_status"
  check "$scene_name: 状態の本番、最初の旧本番、Googleに足すURL" \
    "PROD_REF=$new_ref OLD_PROD_REF=$prod_ref GOOGLE_URL=$(callback_of "$new_ref")" "$(state_lines PROD_REF OLD_PROD_REF GOOGLE_URL)"
  check_contains "$scene_name: Googleの本番のクライアントIDを表示する" "Googleの本番のクライアントID: verify-tools.apps.googleusercontent.com" "$run_output"
  check_contains "$scene_name: Googleに足すURLを表示する" "Googleの戻り先に足すURL: $(callback_of "$new_ref")" "$run_output"
  check "$scene_name: 手元のmainが、切り替えのコミットを取り込んでいる" "main:$(origin_main)" \
    "$(git -C "$clone" rev-parse --abbrev-ref HEAD):$(git -C "$clone" rev-parse HEAD)"
  check "$scene_name: シェルは、ブランチもworktreeも作らない" "refs/heads/main:1" \
    "$(git --git-dir "$origin" for-each-ref --format='%(refname)' refs/heads):$(git -C "$clone" worktree list | wc -l)"
  run 'recovery cd running'
  expect_ok "切り替えた後の、通常のCDの判定"
fi

if scene "切り替え: CDの判定が不合格なら状態を変えず、記録が合格になった後の再実行で切り替わる"; then
  begin_switch
  merge_ref "$new_ref" "$stopped_api"
  run 'recovery cd running'
  expect_ng "CDの判定が不合格の切り替え"
  check "$scene_name: 本番のIDを替えず、旧本番を記録しない" "PROD_REF=$prod_ref" "$(state_lines PROD_REF OLD_PROD_REF)"
  jq --arg log "$(cd_log "$new_ref" yes "$running_api")" '.[-1].log = $log' "$work/gh/runs.json" >"$work/gh/runs.json.new"
  mv "$work/gh/runs.json.new" "$work/gh/runs.json"
  run 'recovery cd running'
  expect_ok "記録が合格になった後の判定"
  check "$scene_name: 本番のIDが新しいID" "PROD_REF=$new_ref" "$(state_lines PROD_REF)"
fi

if scene "CD: mainの本番のIDが、状態の本番、新しいプロジェクト、旧本番のどれとも違えば、CDを待たずに不合格にする"; then
  begin_switch
  merge_ref "$other_ref" "$running_api"
  run 'recovery cd running'
  expect_ng "どれとも違うIDの cd running"
  check_contains "$scene_name: mainの本番のIDを示す" "$other_ref" "$run_last"
  run 'recovery cd stopped'
  expect_ng "どれとも違うIDの cd stopped"
  check "$scene_name: 実行の一覧、記録、待ち、起動を呼ばない" 0 "$(gh_run_calls)"
fi

# R2の値(アクセスキーID、シークレット)は、R2を使う最初の操作が尋ねる。
r2_values=("$r2_access_key_id" "$r2_secret")
fetch_deletions() { # fetch_deletions [R2の値...]
  run 'recovery deletions' "$@"
  expect_ok "削除ログの一覧の取得"
}

# enter_second: 作り直した新しいプロジェクトの値を入れる(値を持っていても、3つの値を尋ねる)。
enter_second() {
  run 'recovery input new' "$other_publishable_key" "$(connection_of "$second_new_ref")" "$new_db_password"
  expect_ok "作り直したプロジェクトの値の入力"
}
# vault_source <ID>: そのプロジェクトのVaultの2件が、目印の値を返すようにする。
vault_source() {
  echo canned >"$work/scene/psql-mode.$1"
  printf '%s\n' "$vault_value" >"$work/scene/psql-stdout"
}
ref_calls() { calls ".name == \"psql\" and (.args | any(contains(\"postgres.$1@\")))"; }

if scene "Vault: 同じシェルでの作り直しは、持っている値を何も尋ねずに登録し、旧本番と前のプロジェクトへ接続しない"; then
  open_session
  enter_prod
  enter_new
  vault_source "$prod_ref"
  run_briefly 'recovery vault copy'
  expect_ok "最初の写し"
  # 作り直したプロジェクトのVaultは空である(使い捨てのDBは、2つのプロジェクトで共通のため消す)。
  scratch_psql -q -c "delete from vault.secrets"
  enter_second
  echo unreachable >"$work/scene/psql-mode.$prod_ref"
  before="$(ref_calls "$prod_ref"):$(ref_calls "$new_ref")"
  run_briefly 'recovery vault copy'
  expect_ok "作り直した後の写し"
  check "$scene_name: 作り直したプロジェクトへ1回書き込む" 1 "$(psql_writes "$second_new_ref")"
  check "$scene_name: 旧本番と前のプロジェクトへ接続しない" "$before" "$(ref_calls "$prod_ref"):$(ref_calls "$new_ref")"
  check "$scene_name: Vaultの登録の記録は、作り直したID" "VAULT_DONE=$second_new_ref" "$(grep '^VAULT_DONE=' "$state_file")"
fi

if scene "Vault: シェルを失った後の作り直しは、前のプロジェクトの値を尋ねて写し、旧本番へ接続しない"; then
  open_session
  enter_prod
  enter_new
  state_put VAULT_DONE "$new_ref"
  close_session
  open_session
  echo unreachable >"$work/scene/psql-mode.$prod_ref"
  vault_source "$new_ref"
  enter_second
  before=$(ref_calls "$prod_ref")
  # 作り直したIDの接続文字列を受け付けると、後の入力がずれて、読まれない入力が残る。
  run 'recovery vault copy' "$(connection_of "$second_new_ref")" "$new_connection" "$new_db_password"
  expect_ok "前のプロジェクトからの写し"
  check_contains "$scene_name: 前の新しいプロジェクトの値を尋ねる" "前の新しいプロジェクトの接続文字列" "$run_output"
  check "$scene_name: 作り直したプロジェクトへ1回書き込む" 1 "$(psql_writes "$second_new_ref")"
  check "$scene_name: 旧本番へ接続しない" "$before" "$(ref_calls "$prod_ref")"
fi

if scene "Vault: 前のプロジェクトにVaultの記録が無い作り直しは、旧本番から写す"; then
  open_session
  enter_prod
  enter_new
  enter_second
  vault_source "$prod_ref"
  echo unreachable >"$work/scene/psql-mode.$new_ref"
  before=$(ref_calls "$prod_ref")
  run_briefly 'recovery vault copy'
  expect_ok "旧本番からの写し"
  check "$scene_name: 旧本番を読んでいる" true "$([[ $(ref_calls "$prod_ref") -gt $before ]] && echo true || echo false)"
  check "$scene_name: 作り直したプロジェクトへ1回書き込む" 1 "$(psql_writes "$second_new_ref")"
fi

if scene "Vault: 中止の後に別のIDでやり直すと、中止したプロジェクトを写し元にせず、旧本番から写す"; then
  open_session
  enter_prod
  enter_new
  state_put VAULT_DONE "$new_ref"
  state_put PREVIOUS_NEW_REF "$other_ref"
  run 'recovery abort-new'
  expect_ok "切り替えの前の中止"
  check "$scene_name: 中止は、前のIDの記録を外し、Vaultの登録の記録を残す" "NEW_ABORTED=$new_ref VAULT_DONE=$new_ref" \
    "$(grep -E '^(PREVIOUS_NEW_REF|NEW_ABORTED|VAULT_DONE)=' "$state_file" | sort | tr '\n' ' ' | sed 's/ $//')"
  # 中止したプロジェクトは削除した。
  echo unreachable >"$work/scene/psql-mode.$new_ref"
  enter_second
  check "$scene_name: 別のIDを受け付けた後、前のIDとやめた記録が無い" "0:0" "$(state_has PREVIOUS_NEW_REF):$(state_has NEW_ABORTED)"
  vault_source "$prod_ref"
  before=$(ref_calls "$new_ref")
  run_briefly 'recovery vault copy'
  expect_ok "旧本番からの写し"
  check "$scene_name: 中止したプロジェクトへ接続せず、別のIDへ1回書き込む" "$before:1" "$(ref_calls "$new_ref"):$(psql_writes "$second_new_ref")"
fi

if scene "切り替え: 新しいプロジェクトを作り直すと、前のプロジェクトの完了(Vault、復元、再同期)を済みとみなさず、最初の旧本番を残す"; then
  begin_switch
  state_put VAULT_DONE "$new_ref"
  do_switch
  run 'recovery resync new'
  expect_ok "最初の新しいプロジェクトの再同期"
  # 前の新しいプロジェクトが残っている間に、作り直したプロジェクトの値を入れ、Vaultを写す。
  enter_second
  check_contains "$scene_name: 前のIDを示す" "$new_ref" "$run_output"
  check_contains "$scene_name: 前の完了の記録を使わないことを示す" "使いません" "$run_output"
  check "$scene_name: 前のIDと、最初の旧本番を記録している" "PREVIOUS_NEW_REF=$new_ref OLD_PROD_REF=$prod_ref" \
    "$(grep -E '^(PREVIOUS_NEW_REF|OLD_PROD_REF)=' "$state_file" | sort -r | tr '\n' ' ' | sed 's/ $//')"
  # 前の新しいプロジェクトのVaultの2件は、目印の値を返す。
  vault_source "$new_ref"
  run_briefly 'recovery vault copy'
  expect_ok "作り直した後のVaultの登録"
  check "$scene_name: vault copy は、作り直したプロジェクトへ書き込む" 1 "$(psql_writes "$second_new_ref")"
  # 前の新しいプロジェクトを削除する。
  echo unreachable >"$work/scene/psql-mode.$new_ref"
  run 'recovery input age' "${r2_values[@]}" "$age_key"
  expect_ok "ageの鍵の入力"
  run "recovery base ${backup_names[1]}"
  expect_ok "土台の選択"
  fetch_deletions
  # 偽の取得は空で、復元そのものは完了しない。復元を始めたこと(migrationの適用)を確かめる。
  run 'recovery restore new'
  check "$scene_name: restore new は、作り直したプロジェクトへmigrationを適用する" 1 "$(db_pushes "$second_new_ref")"
  do_switch "$second_new_ref"
  check "$scene_name: 2回目の切り替えの後も、旧本番は最初のID" "PROD_REF=$second_new_ref OLD_PROD_REF=$prod_ref" "$(state_lines PROD_REF OLD_PROD_REF)"
  run 'recovery resync new'
  expect_ok "作り直した後の再同期"
  check "$scene_name: resync new は、作り直したプロジェクトへ書き込む" 2 "$(psql_writes "$second_new_ref")"
fi

if scene "戻し: mainが最初の旧本番へ戻ると、cd stopped の合格の後に本番のIDを戻し、その後に新しいプロジェクトをやめられる"; then
  begin_switch
  set_http prod stop
  do_switch
  merge_ref "$prod_ref" "$stopped_api"
  before=$(cat "$state_file")
  run 'recovery cd running'
  expect_ng "戻しに cd running"
  run 'recovery abort-new'
  expect_ng "状態の本番が新しいプロジェクトのままの中止"
  check "$scene_name: NGでは状態を変えない" "$before" "$(cat "$state_file")"
  run 'recovery cd stopped'
  check "$scene_name: 最後の行" "OK 本番の接続先が旧本番($prod_ref)へ戻り、Data APIは止まっています" "$run_last"
  check "$scene_name: 終了状態" 0 "$run_status"
  check "$scene_name: 状態の本番が旧本番" "PROD_REF=$prod_ref" "$(state_lines PROD_REF)"
  check_contains "$scene_name: Googleから除くURLを表示する" "Googleの戻り先から除くURL: $(callback_of "$new_ref")" "$run_output"
  check "$scene_name: 手元のmainが、戻しのコミットを取り込んでいる" "$(origin_main)" "$(git -C "$clone" rev-parse HEAD)"
  run 'recovery abort-new'
  expect_ok "戻した後の中止"
  check_contains "$scene_name: やめたプロジェクトを表示する" "使うのをやめた新しいプロジェクト: $new_ref" "$run_output"
  check "$scene_name: やめたプロジェクトを記録する" "NEW_ABORTED=$new_ref" "$(state_lines NEW_ABORTED)"
  before=$(cat "$state_file")
  run 'recovery abort-new'
  expect_ok "2回目の中止"
  check "$scene_name: 2回目は状態を変えない" "$before" "$(cat "$state_file")"
fi

if scene "中止: 新しいプロジェクトの記録が無ければ不合格にする"; then
  open_session
  enter_prod
  run 'recovery abort-new'
  expect_ng "新しいプロジェクトの記録が無い中止"
fi

if scene "中止: 切り替えの前に新しいプロジェクトをやめると、ghを呼ばずに記録し、土台の対象が本番に戻る"; then
  begin_stopped
  enter_new
  fetch_deletions "${r2_values[@]}"
  before=$(calls '.name == "gh"')
  run 'recovery abort-new'
  expect_ok "切り替えの前の中止"
  check "$scene_name: ghを呼ばない" "$before" "$(calls '.name == "gh"')"
  check "$scene_name: 使うのをやめた新しいプロジェクトを記録する" "NEW_ABORTED=$new_ref" "$(grep '^NEW_ABORTED=' "$state_file")"
  before=$(calls ".name == \"psql\" and (.args | any(contains(\"postgres.$new_ref@\")))")
  run 'recovery sql base' "$change_row" '\q'
  check_contains "$scene_name: sql base は読み取り専用で、updateが失敗する" "read-only transaction" "$run_output"
  check "$scene_name: sql base の接続先は本番" "postgresql://postgres.$prod_ref@" "$(last_psql '.args | map(select(test("^postgres(ql)?://"))) | first' | sed 's/@.*/@/')"
  echo "$change_row" >"$clone/.recovery-work/writeback.sql"
  run 'recovery writeback writeback.sql'
  check "$scene_name: writeback の接続先は本番" "postgresql://postgres.$prod_ref@" "$(writeback_targets | sed 's/@.*/@/')"
  check "$scene_name: 新しいプロジェクトの接続先でpsqlを呼ばない" "$before" "$(calls ".name == \"psql\" and (.args | any(contains(\"postgres.$new_ref@\")))")"
  check "$scene_name: 行が変わらない" before "$(row_value)"
  # 同じプロジェクトで続ける時は、値を入れ直すと、土台の対象が新しいプロジェクトに戻る。
  enter_new
  check "$scene_name: 値を受け付けた後、やめた記録が無い" 0 "$(state_has NEW_ABORTED)"
  run 'recovery sql base' '\q'
  check "$scene_name: 入れ直した後の sql base の接続先は新しいプロジェクト" "postgresql://postgres.$new_ref@" "$(last_psql '.args | map(select(test("^postgres(ql)?://"))) | first' | sed 's/@.*/@/')"
fi

# ---- DBの操作 ----
# begin_writeback: 止めたままの本番へ書き戻す直前の状態(削除ログの一覧は取得済み、書き戻しのファイルは行を変える)。
begin_writeback() {
  begin_stopped
  fetch_deletions "${r2_values[@]}"
  echo "$change_row" >"$clone/.recovery-work/writeback.sql"
}

if scene "sql: 既定の接続は読み取り専用で、updateは失敗し、行が変わらない"; then
  open_session
  enter_prod
  run 'recovery sql prod' "$change_row" '\q'
  check_contains "$scene_name: updateが読み取り専用で失敗する" "read-only transaction" "$run_output"
  check "$scene_name: 行が変わらない" before "$(row_value)"
  before=$(calls '.name == "psql"')
  run_briefly 'recovery sql prod --write'
  expect_ng "--write を付けた sql"
  check "$scene_name: --write では psql を呼ばない" "$before" "$(calls '.name == "psql"')"
fi

if scene "sql: 一時DBの接続は書き込めて、手順書の一時表の作成と読み込みが通る"; then
  open_session
  run 'recovery refs'
  expect_ok "状態を作る"
  state_put LOCAL_DB aims-recovery
  echo '00000000-0000-4000-8000-00000000000a,1,1' >"$clone/.recovery-work/range.csv"
  # recovery/procedures/04_repair.md が、一時DBのpsqlに貼らせる文(一時表の作成と、作業ディレクトリのファイルの読み込み)。
  mapfile -t pasted < <(grep -E "^(create temp table range_shots |\\\\copy range_shots from )" recovery/procedures/04_repair.md | awk '!seen[$0]++')
  check "$scene_name: 手順書に、貼る文が2行ある" 2 "${#pasted[@]}"
  run_pasted 'recovery sql local' "${pasted[@]}" "select 'rows=' || count(*) from range_shots;" '\q'
  expect_ok "一時DBのpsql"
  check_contains "$scene_name: 一時表へ読み込めている" "rows=1" "$run_output"
  check_lacks "$scene_name: エラーが無い" "ERROR" "$run_output"
  check "$scene_name: psqlは -X 付きで、読み取り専用の設定(PSQLRC)を渡さない" true \
    "$(last_psql '(.args | index("-X") != null) and (.env | index("PSQLRC") == null)')"
fi

if scene "書き戻し: 確かめ(check-writeback.sql)が通らなければ確定せず、戻り先を示さない"; then
  begin_writeback
  run 'recovery writeback writeback.sql'
  expect_ng "確かめが通らない書き戻し"
  check "$scene_name: 行が変わらない" before "$(row_value)"
  check_lacks "$scene_name: 戻り先を示さない" "recovery/procedures/05_resume.md" "$run_output"
  check "$scene_name: 接続先のユーザー名が、状態から決まる書き戻し先(本番)のID" "postgresql://postgres.$prod_ref@" "$(writeback_targets | sed 's/@.*/@/')"
fi

if scene "書き戻し: 行の途中に end の文があるファイルは、確かめの前に拒否し、行頭の end を持つDOブロックは実行する"; then
  begin_writeback
  echo "$change_row end;" >"$clone/.recovery-work/writeback.sql"
  before=$(calls '.name == "psql" or .name == "curl" or .name == "aws"')
  run 'recovery writeback writeback.sql'
  expect_ng "行の途中に end があるファイル"
  check "$scene_name: psql、停止の確かめ、削除ログの取得を呼ばない" "$before" "$(calls '.name == "psql" or .name == "curl" or .name == "aws"')"
  printf '%s\n' 'do $$' 'begin' "  $change_row" 'end;' '$$;' >"$clone/.recovery-work/writeback.sql"
  run 'recovery writeback writeback.sql'
  check "$scene_name: DOブロックのファイルは実行に進む" "postgresql://postgres.$prod_ref@" "$(writeback_targets | sed 's/@.*/@/')"
  check "$scene_name: 行が変わらない(確かめが通らない)" before "$(row_value)"
fi

if scene "書き戻し: 書き戻し先の旧本番が稼働の応答なら、ファイルを実行しない"; then
  begin_writeback
  set_http prod running
  run 'recovery writeback writeback.sql'
  expect_ng "稼働中の本番への書き戻し"
  check "$scene_name: ファイルを実行せず、行が変わらない" ":before" "$(writeback_targets):$(row_value)"
fi

if scene "書き戻し: 削除ログの一覧が取り直しと違えば、ファイルを実行しない"; then
  begin_writeback
  printf 'deletions/%s\tdeletions/%s\tdeletions/%s\n' "${deleted_users[@]}" d0000000-0000-4000-8000-000000000003 >"$work/scene/aws-deletions"
  run 'recovery writeback writeback.sql'
  expect_ng "削除ログが変わった後の書き戻し"
  check "$scene_name: ファイルを実行せず、行が変わらない" ":before" "$(writeback_targets):$(row_value)"
fi

if scene "復元: 停止の始まりより前の保全しか無ければ、新しいプロジェクトへ復元せず、R2もmigrationも書き込みも呼ばない"; then
  begin_stopped
  take_backup "止め直す前の保全"
  set_http prod running
  run 'recovery stopped'
  expect_ng "稼働の応答"
  set_http prod stop
  run 'recovery stopped'
  expect_ok "止め直した後の停止の確かめ"
  enter_new
  fetch_deletions "${r2_values[@]}"
  before=$(calls '.name == "aws" or .name == "supabase"')
  run 'recovery restore new'
  expect_ng "古い保全だけでの復元"
  check "$scene_name: awsとsupabaseを呼ばない" "$before" "$(calls '.name == "aws" or .name == "supabase"')"
  check "$scene_name: 書き込みのpsqlを呼ばない" 0 "$(psql_writes "$new_ref")"
fi

# begin_restore_local: 修復の元を選び、削除ログの一覧を取得した状態。
begin_restore_local() {
  open_session
  run 'recovery input age' "${r2_values[@]}" "$age_key"
  expect_ok "ageの鍵の入力"
  run "recovery source ${backup_names[0]}"
  expect_ok "修復の元の選択"
  fetch_deletions
}
if scene "一時DB: 公開先を127.0.0.1に限るネットワークで起動し、dockerの引数に他の公開先が無い"; then
  begin_restore_local
  # 偽の取得は空で、復元そのものは完了しない。一時DBの起動の形を確かめる。
  run 'recovery restore local'
  check "$scene_name: dockerの引数の公開するポートが、全て 127.0.0.1: で始まる" "" \
    "$(jq -rs '[.[] | select(.name == "docker") | .args as $args | range(0; $args | length)
        | select($args[.] == "-p" or $args[.] == "--publish") | $args[. + 1] | select(startswith("127.0.0.1:") | not)] | join("\n")' "$calls_log")"
  check "$scene_name: ネットワークの公開先が127.0.0.1" 1 \
    "$(calls '.name == "docker" and .args[0:2] == ["network", "create"] and (.args | index("com.docker.network.bridge.host_binding_ipv4=127.0.0.1") != null)')"
  network=$(jq -rs '[.[] | select(.name == "docker" and .args[0:2] == ["network", "create"]) | .args | last] | first' "$calls_log")
  check "$scene_name: 一時DBを、そのネットワークで起動する" 1 \
    "$(jq -s --arg network "$network" '[.[] | select(.name == "supabase" and .args[0:2] == ["db", "start"]) | .args as $args
        | select(($args | index("--network-id")) as $at | $at != null and $args[$at + 1] == $network)] | length' "$calls_log")"
fi

if scene "一時DB: 公開先が127.0.0.1だけでなければ、破棄して復元しない"; then
  begin_restore_local
  echo '[[ $1 != port ]] || echo "5432/tcp -> 0.0.0.0:55422"' >"$work/scene/docker.handler"
  run 'recovery restore local'
  expect_ng "公開先が0.0.0.0の一時DB"
  check "$scene_name: migrationを適用しない" 0 "$(calls '.name == "supabase" and .args[0:2] == ["db", "push"]')"
  check "$scene_name: 一時DBを止める" 1 "$(calls '.name == "supabase" and .args[0] == "stop"')"
fi

if scene "削除ログ: 取り直した一覧が同じなら合格、違うか取得に失敗すれば不合格で、利用者のIDを出さない"; then
  open_session
  fetch_deletions "${r2_values[@]}"
  run 'recovery deletions --compare'
  expect_ok "同じ一覧"
  shown=$run_output
  added_user=d0000000-0000-4000-8000-000000000003
  printf 'deletions/%s\tdeletions/%s\tdeletions/%s\n' "${deleted_users[@]}" "$added_user" >"$work/scene/aws-deletions"
  run 'recovery deletions --compare'
  expect_ng "違う一覧"
  shown+=$run_output
  : >"$work/scene/aws-deletions-fails"
  run 'recovery deletions --compare'
  expect_ng "取得の失敗"
  shown+=$run_output
  for user in "${deleted_users[@]}" "$added_user"; do
    check_lacks "$scene_name: 利用者のIDを出さない" "$user" "$shown"
  done
fi

if scene "再同期: 切り替えのCDの前は、新しいプロジェクトへ書き込まない"; then
  open_session
  enter_prod
  enter_new
  run 'recovery resync new'
  expect_ng "切り替えの前の再同期"
  check "$scene_name: 書き込みのpsqlを呼ばない" 0 "$(psql_writes "$new_ref")"
fi

if scene "再同期: 切り替えのCDの後は、新しいプロジェクトへ1回だけ書き込み、再実行で増やさない"; then
  begin_switch
  do_switch
  run 'recovery resync new'
  expect_ok "切り替えの後の再同期"
  check "$scene_name: 書き込みのpsqlは新しいプロジェクトへ1回で、旧本番へは無い" "1:0" "$(psql_writes "$new_ref"):$(psql_writes "$prod_ref")"
  run 'recovery resync new'
  check "$scene_name: 再実行で書き込みを増やさない" 1 "$(psql_writes "$new_ref")"
fi

npx_calls() { jq -cs '[.[] | select(.name == "npx") | .args]' "$calls_log"; }
if scene "Vault: 鍵の作り直しが済んでいれば、Workerの鍵を入れ直さず、鍵を引数に渡さない"; then
  open_session
  enter_prod
  enter_new
  run 'recovery vault new-key' "$worker_url"
  expect_ok "鍵の作り直し"
  run 'recovery vault new-key'
  check "$scene_name: wrangler secret put は1回で、引数に鍵が無い" '[["wrangler@4","secret","put","authKey"]]' "$(npx_calls)"
  check "$scene_name: 鍵は標準入力で渡している" true \
    "$(jq -s '[.[] | select(.name == "npx")] | first | .stdin != "" and .stdin != "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"' "$calls_log")"
fi

# ---- 道具、開始、片付け ----
aws_line() { grep '^AWS CLI' <<<"$run_output" | sed 's/.*: //' | tr -d '\r' | tail -n 1; }
if scene "道具: AWS CLIは、2.33.26以上で、使う呼び出しの形が通る時だけ合格にする"; then
  open_session
  for version in "2.33.25 NG" "2.33.26 OK" "2.4.0 NG"; do
    echo "aws-cli/${version% *} Python/3.13.7 Linux/6.8.0 exe/x86_64.ubuntu.24" >"$work/scene/aws-version"
    run 'recovery tools'
    check "$scene_name: 版 ${version% *}" "${version#* }" "$(aws_line)"
  done
  echo "aws-cli/2.33.26 Python/3.13.7 Linux/6.8.0 exe/x86_64.ubuntu.24" >"$work/scene/aws-version"
  : >"$work/scene/aws-skeleton-fails"
  run 'recovery tools'
  check "$scene_name: 引数の組み立て(--generate-cli-skeleton)が失敗" NG "$(aws_line)"
fi

if scene "道具: AWS CLIが不合格でも、開始と停止の確かめは動き、R2を使う操作は値を尋ねずに止まる"; then
  echo "aws-cli/2.4.0 Python/3.8.8 Linux/6.8.0 exe/x86_64.ubuntu.24" >"$work/scene/aws-version"
  open_session
  run 'recovery start'
  expect_ok "開始"
  check "$scene_name: 開始は、道具の結果を表示する" NG "$(aws_line)"
  enter_prod
  set_http prod stop
  run 'recovery stopped'
  expect_ok "停止の確かめ"
  run_briefly 'recovery deletions'
  expect_ng "R2を使う操作"
fi

if scene "道具: 取得したAWS CLIのSHA-256が合わなければ、導入しない"; then
  echo "aws-cli/2.4.0 Python/3.8.8 Linux/6.8.0 exe/x86_64.ubuntu.24" >"$work/scene/aws-version"
  echo "not the distribution" >"$work/scene/awscli.zip"
  set_http awscli.amazonaws.com "file:$work/scene/awscli.zip"
  open_session
  run 'recovery tools --install-aws'
  expect_ng "SHA-256が合わない取得物"
  check "$scene_name: 取得を試みている" 1 "$(jq -s '[.[] | select(.host == "awscli.amazonaws.com")] | length' "$work/http.log")"
  check "$scene_name: \$HOME/.local/aws-cli ができない" 無い "$([[ -e $work/home/.local/aws-cli ]] && echo ある || echo 無い)"
fi

if scene "開始: mainに shell.sh を変えるコミットがあれば、同じセッションで読み直す"; then
  open_session
  rm -rf "$work/pusher"
  git clone -q "$origin" "$work/pusher"
  echo '_recovery_op_refs() { _recovery_done="verify-tools-reloaded"; }' >>"$work/pusher/recovery/scripts/shell.sh"
  temp_git "$work/pusher" commit -qam "change shell.sh"
  temp_git "$work/pusher" push -q origin main
  run 'recovery start'
  expect_ok "開始"
  run 'recovery refs'
  check_contains "$scene_name: 続く操作が、新しい定義で動く" "verify-tools-reloaded" "$run_last"
fi

if scene "開始: 状態と作業データがあれば消さずに、済んだ操作を表示し、追跡中のファイルに変更があれば止まる"; then
  open_session
  enter_prod
  set_http prod stop
  run 'recovery stopped'
  expect_ok "Data APIの停止"
  echo kept >"$clone/.recovery-work/kept.txt"
  stopped_at=$(sed -n 's/^STOPPED_AT=//p' "$state_file")
  close_session
  open_session
  run 'recovery start'
  expect_ok "新しいセッションでの開始"
  check "$scene_name: 作業データを消さない" kept "$(cat "$clone/.recovery-work/kept.txt" 2>&1)"
  check_contains "$scene_name: 済んだ操作(停止の始まり)を表示する" "$stopped_at" "$run_output"
  echo "# verify-tools" >>"$clone/supabase/config.toml"
  run 'recovery start'
  expect_ng "追跡中のファイルに変更がある開始"
fi

if scene "片付け: 作業ディレクトリと、記録した一時DBとネットワークだけを消し、他のファイルを残す"; then
  open_session
  run 'recovery refs'
  expect_ok "状態を作る"
  state_put LOCAL_DB aims-recovery
  echo untracked >"$clone/verify-tools-untracked.txt"
  echo other >"$work/home/verify-tools-other.txt"
  run 'recovery cleanup'
  expect_ok "片付け"
  check "$scene_name: .recovery-work/ が無い" 無い "$([[ -e $clone/.recovery-work ]] && echo ある || echo 無い)"
  check "$scene_name: 他のファイルは残る" "untracked:other" "$(cat "$clone/verify-tools-untracked.txt" 2>&1):$(cat "$work/home/verify-tools-other.txt" 2>&1)"
  check "$scene_name: 止めて消すのは、記録した名前の一時DBとネットワークだけ" \
    '[["stop","--no-backup","--project-id","aims-recovery"],["network","rm","aims-recovery"]]' \
    "$(jq -cs '[.[] | select((.name == "supabase" and .args[0] != "--version") or (.name == "docker" and .args[0] != "info")) | .args]' "$calls_log")"
fi

# ---- 秘密の値が、引数、画面、ファイル、他の道具の環境に出ていない(全場面の記録) ----
close_session
keep_records
if [[ -z $only ]]; then
  leaks=$(
    while IFS= read -r marker; do
      # 引数(偽物の記録)、画面、作業ディレクトリ、HOME(履歴を含む)。
      grep -rlF -- "$marker" "$work/records" | sed "s|^$work/records/|目印の値があります: 場面 |"
    done <"$work/markers"
    for connection in "$prod_connection" "$new_connection"; do
      grep -rlF --exclude=calls.jsonl -- "$connection" "$work/records" | sed "s|^$work/records/|接続文字列の全体があります: 場面 |"
    done
    # 環境で秘密を受けてよいのは、DBへ接続するpsqlと supabase db push(DBのパスワード。psqlはVaultの値も)と、aws(R2の値)だけ。
    cat "$work"/records/*/calls.jsonl | jq -rs '[.[]
      | (.name == "psql" or (.name == "supabase" and .args[0:2] == ["db", "push"])) as $database
      | (if .name == "psql" then ["PGPASSWORD", "RECOVERY_VAULT_ENDPOINT", "RECOVERY_VAULT_KEY"]
         elif $database then ["PGPASSWORD"]
         elif .name == "aws" then ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"] else [] end) as $allowed
      | .name as $name
      | ((.secret_env - $allowed)[] | "\($name) が、秘密の値を環境変数 \(.) で受けています"),
        (select(($database | not) and (.env | index("PGPASSWORD") != null)) | "\($name) \(.args[0:2] | join(" ")) が PGPASSWORD を受けています"),
        (select($name != "aws" and (.env | any(. == "AWS_ACCESS_KEY_ID" or . == "AWS_SECRET_ACCESS_KEY"))) | "\($name) がR2の値を受けています")]
      | unique | join("\n")'
  )
  check "秘密の値(DBのパスワード、R2の秘密、ageの鍵、Vaultの値、接続文字列の全体)が、引数、画面、ファイル、他の道具の環境に無い" "" "$(sort -u <<<"$leaks")"
  check "シェルは、PRを扱うghを呼ばず、無くなった状態のキー(KEY_REPLACED、SWITCH_PR、SWITCH_COMMIT)を書かない" "0:" \
    "$(cat "$work"/records/*/calls.jsonl | jq -s '[.[] | select(.name == "gh" and .args[0] == "pr")] | length'):$(grep -rlE '^(KEY_REPLACED|SWITCH_PR|SWITCH_COMMIT)=' "$work"/records/*/recovery-work/state 2>/dev/null || true)"
  check "偽のpsqlが、Vaultの目印の値を返す場面を通っている" true \
    "$(cat "$work"/records/*/calls.jsonl | jq -s 'any(.[]; .name == "psql" and (.secret_env | index("RECOVERY_VAULT_KEY") != null))')"
fi

if [[ $failures -gt 0 ]]; then
  echo "verify-tools: $failures 件の失敗" >&2
  exit 1
fi
echo "verify-tools: 全て合格"
