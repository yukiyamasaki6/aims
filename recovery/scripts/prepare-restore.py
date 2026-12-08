#!/usr/bin/env python3
"""復元(recovery/mechanism.md)の準備。取得の記録にある版のmigrationだけを持つ、Supabase CLIの作業ディレクトリを作る。

使い方: python3 recovery/scripts/prepare-restore.py <取得の出力のディレクトリ> <出力先(まだ無いディレクトリ)>

migrationは、取得の記録のcommitから取り出す。このスクリプトのあるリポジトリのGitオブジェクトを読むだけで、
checkout、index、参照を変えない。DB、Supabase、R2へは接続しない。
"""

import json
import shutil
import subprocess
import sys
from pathlib import Path

REPOSITORY = Path(__file__).resolve().parents[2]
MIGRATIONS = "supabase/migrations"
# db pushに要る設定だけを持つ。認証、Vault、seed、linkの情報は持ち込まない。
CONFIG = """project_id = "aims-restore"

[db]
major_version = 17

[db.migrations]
enabled = true

[db.seed]
enabled = false
"""


class PrepareError(Exception):
    """準備を続けられない理由。"""


def read_manifest(backup_dir: Path) -> tuple[str, list[str]]:
    """取得の記録の、commitと版の一覧を返す。"""
    path = backup_dir / "manifest.json"
    try:
        manifest = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise PrepareError(f"取得の記録を読めません: {path}: {error}") from error
    return manifest["commit"], sorted(manifest["migration_versions"])


def git(*args: str) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(["git", "-C", str(REPOSITORY), *args], capture_output=True, check=False)


def git_output(*args: str) -> bytes:
    result = git(*args)
    if result.returncode != 0:
        reason = result.stderr.decode(errors="replace").strip()
        raise PrepareError(f"Gitの読み出しに失敗しました: git {' '.join(args)}: {reason}")
    return result.stdout


def select_migrations(commit: str, versions: list[str]) -> list[tuple[str, str]]:
    """版ごとのmigrationのファイルを選び、(ファイル名, object ID)で返す。"""
    kind = git("cat-file", "-t", commit)
    if kind.returncode != 0 or kind.stdout.strip() != b"commit":
        raise PrepareError(
            f"取得のcommit {commit} がローカルのGitにありません。{REPOSITORY} でgit fetchして取得してから、やり直してください。"
        )
    entries = {}
    for record in git_output("ls-tree", "-z", commit, "--", f"{MIGRATIONS}/").split(b"\0"):
        if not record:
            continue
        metadata, path = record.split(b"\t", 1)
        name = path.decode(errors="surrogateescape").rsplit("/", 1)[-1]
        entries[name.split("_", 1)[0]] = (name, metadata.decode().split()[2])
    missing = [version for version in versions if version not in entries]
    if missing:
        raise PrepareError(f"取得のcommit {commit} に、次の版のmigrationのファイルがありません: {', '.join(missing)}")
    return [entries[version] for version in versions]


def write_workdir(out: Path, migrations: list[tuple[str, str]]) -> None:
    """新しいディレクトリへ作業ディレクトリを書く。失敗したら、作ったディレクトリを消す。"""
    try:
        out.mkdir()
    except OSError as error:
        raise PrepareError(f"出力先は、まだ無いディレクトリを指定してください: {out}: {error.strerror}") from error
    try:
        directory = out / MIGRATIONS
        directory.mkdir(parents=True)
        (out / "supabase" / "config.toml").write_text(CONFIG, encoding="utf-8")
        for name, object_id in migrations:
            (directory / name).write_bytes(git_output("cat-file", "blob", object_id))
    except BaseException:
        shutil.rmtree(out)
        raise


def main(arguments: list[str]) -> int:
    if len(arguments) != 2:
        print("使い方: prepare-restore.py <取得の出力のディレクトリ> <出力先(まだ無いディレクトリ)>", file=sys.stderr)
        return 2
    backup_dir, out = (Path(argument) for argument in arguments)
    try:
        commit, versions = read_manifest(backup_dir)
        migrations = select_migrations(commit, versions)
        write_workdir(out, migrations)
    except (PrepareError, OSError) as error:
        print(error, file=sys.stderr)
        return 1
    print(f"取得のcommit {commit} から、次の版のmigrationを準備しました: {out}")
    for name, _ in migrations:
        print(f"  {name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
