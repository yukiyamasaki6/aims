#!/usr/bin/env bash
# 復元(recovery/mechanism.md)のDBの部分。取得(dump-db.sh)の出力を、取得の版のmigrationだけを適用した空の復元先へ入れ、確かめる。
# 手順の全体と前提は recovery/mechanism.md に従う。
#
# 使い方: DATABASE_URL=<復元先の接続文字列> recovery/scripts/restore-db.sh <取得の出力のディレクトリ> [削除の記録の利用者IDの一覧]
#   利用者IDの一覧は、1行に1つの利用者ID(R2のdeletions/のオブジェクト名から接頭を除いたもの)。省略すると削除の後の状態へ戻す段階を行わない
#
# 削除の記録の利用者IDの形を確かめた後、1つの接続の1つのトランザクションで次を行う。どれかが失敗したら、確定せずに止まる:
#   1. 復元先のmigration履歴の版が、取得の記録と一致することを確かめる
#   2. 復元先に、匿名化先のほかの利用者がいないことを確かめる(記録は必ず利用者に連なるため、利用者がいなければ記録も無い)
#   3. 取得にある表を空にしてから(migrationが入れた行を消す)、トリガーと外部キーの検査を止めてデータを入れる
#   4. 各表の行数が取得の記録と一致することを確かめる(途中で終わったデータを確定しないため)
#   5. 削除の記録にある利用者を、展開の時点の規則(apply-deletions.sql)で削除の後の状態へ戻す(居なければ何もしない)
#   6. 確定する
set -euo pipefail

backup_dir=${1:?取得の出力のディレクトリを指定してください}
deletions_file=${2:-}
: "${DATABASE_URL:?DATABASE_URLに復元先の接続文字列を指定してください}"

manifest=$backup_dir/manifest.json
data=$backup_dir/data.sql
apply_deletions=$(cd "$(dirname "$0")" && pwd)/apply-deletions.sql
uuid_pattern='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'

fail() {
  echo "$*" >&2
  exit 1
}

deletion_ids=()
if [[ -n $deletions_file ]]; then
  line=0
  # 末尾に改行の無い最後の行も読む。
  while read -r user_id || [[ -n $user_id ]]; do
    line=$((line + 1))
    [[ -z $user_id ]] && continue
    [[ $user_id =~ $uuid_pattern ]] || fail "利用者IDの形ではありません: $deletions_file の${line}行目"
    deletion_ids+=("$user_id")
  done <"$deletions_file"
fi

umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

manifest_literal=$(jq -c . "$manifest" | sed "s/'/''/g")
ids_literal=$(
  IFS=,
  echo "${deletion_ids[*]}"
)

{
  cat <<'SQL'
\echo 1. migrationの版を確かめます
begin isolation level read committed;
set local search_path = '';
set local row_security = off;
SQL
  printf "create temporary table restore_input on commit drop as\n  select '%s'::jsonb as manifest, '{%s}'::uuid[] as deletion_ids;\n" \
    "$manifest_literal" "$ids_literal"
  cat <<'SQL'

do $$
declare
  v_missing text;
  v_extra text;
begin
  select string_agg(d.version, ', ' order by d.version) into v_missing
  from (
    select jsonb_array_elements_text(i.manifest -> 'migration_versions') from pg_temp.restore_input i
    except
    select m.version::text from supabase_migrations.schema_migrations m
  ) as d (version);
  select string_agg(d.version, ', ' order by d.version) into v_extra
  from (
    select m.version::text from supabase_migrations.schema_migrations m
    except
    select jsonb_array_elements_text(i.manifest -> 'migration_versions') from pg_temp.restore_input i
  ) as d (version);
  if v_missing is not null or v_extra is not null then
    raise exception '復元先のmigrationの版が取得と一致しません(不足: %、余分: %)。取得の記録にある版のmigrationだけを適用してください',
      coalesce(v_missing, 'なし'), coalesce(v_extra, 'なし');
  end if;
end;
$$;

\echo 2. 復元先に利用者がいないことを確かめます
do $$
begin
  -- 匿名化先の利用者は、migrationが作る。
  if exists (select 1 from auth.users where id <> '00000000-0000-4000-8000-000000000001') then
    raise exception '復元先に利用者がいます。利用者や記録のあるDBへは復元できません';
  end if;
end;
$$;

\echo 3. データを入れます
do $$
declare
  v_tables text;
begin
  select string_agg(format('%I.%I', p.ident[1], p.ident[2]), ', ') into v_tables
  from pg_temp.restore_input i,
    jsonb_object_keys(i.manifest -> 'row_counts') as k (name),
    lateral (select parse_ident(k.name) as ident) as p;
  execute 'truncate table ' || v_tables;
end;
$$;
\i :data_file
-- data.sqlの設定(session_replication_role = replicaなど)を、確認と削除の前に通常へ戻す。
reset all;
set local session_replication_role = origin;
set local row_security = off;

\echo 4. 行数を確かめます
set local search_path = '';
do $$
declare
  c record;
  v_actual bigint;
  v_failures text[] := '{}';
begin
  for c in
    select e.key as name, e.value::numeric as expected, parse_ident(e.key) as ident
    from pg_temp.restore_input i, jsonb_each_text(i.manifest -> 'row_counts') as e
    order by e.key
  loop
    execute format('select count(*) from %I.%I', c.ident[1], c.ident[2]) into v_actual;
    if v_actual <> c.expected then
      v_failures := v_failures || format('%s 取得 %s 復元 %s', c.name, c.expected, v_actual);
    end if;
  end loop;
  if cardinality(v_failures) > 0 then
    raise exception '行数が一致しません: %', array_to_string(v_failures, ', ');
  end if;
end;
$$;

reset search_path;

\if :with_deletions
\echo 5. 削除の記録にある利用者を、削除の後の状態へ戻します
\i :apply_deletions_file
\else
\echo 5. 削除の記録の一覧が指定されていないため、削除の後の状態へ戻す段階を行いません
\endif

\echo 6. 確定します
commit;
SQL
} >"$work/restore.sql"

with_deletions=false
if [[ -n $deletions_file ]]; then
  with_deletions=true
fi

# エラーの詳細(行の内容を含み得るDETAILとCONTEXT)は表示しない。
if ! psql "$DATABASE_URL" -X -q -o /dev/null -v ON_ERROR_STOP=1 -v VERBOSITY=terse \
  -v data_file="$data" -v with_deletions="$with_deletions" -v apply_deletions_file="$apply_deletions" \
  -f "$work/restore.sql"; then
  fail "復元を確定せずに止まったか、確定の成否が分かりません。上の理由を確かめ、recovery/procedures/01_triage.md の「復元に失敗した場合」に従ってください。"
fi
if [[ $with_deletions == true ]]; then
  echo "削除の記録の ${#deletion_ids[@]} 件を処理しました"
fi
echo "復元のDBの部分を終えました"
