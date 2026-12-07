#!/usr/bin/env python3
"""本番かプレビューのSupabaseプロジェクトのIDを、supabase/config.tomlから出す(recovery/mechanism.md)。

使い方: python3 recovery/scripts/project-ref.py <production|preview> [config.tomlのパス]

本番とプレビューの接続先は、それぞれ [remotes.production] と [remotes.preview] の project_id だけで決まる。
本番はCD、毎日のバックアップ、復旧用のシェルが、プレビューはプレビューDBの同期(sync-preview-db.yml)が読む。
成功すると、標準出力にIDの1行だけを出す。失敗すると、標準出力には何も出さず、理由を標準エラーに出して0以外で終わる。
IDが20文字の英小文字でない場合と、本番とプレビューが同じIDの場合は失敗にする(本番の設定をプレビューへ当てる誤りを、linkの前に止める)。
"""

import re
import sys
import tomllib
from pathlib import Path

REMOTES = ("production", "preview")
DEFAULT_CONFIG = Path(__file__).resolve().parents[2] / "supabase" / "config.toml"


def read_refs(path: Path) -> dict[str, str]:
    """本番とプレビューのIDを読み、形と重複を確かめる。"""
    try:
        with path.open("rb") as file:
            config = tomllib.load(file)
    except (OSError, tomllib.TOMLDecodeError) as error:
        raise ValueError(f"設定を読めません: {path}: {error}") from error
    refs = {}
    for remote in REMOTES:
        section = config.get("remotes", {}).get(remote, {}) if isinstance(config.get("remotes"), dict) else {}
        ref = section.get("project_id") if isinstance(section, dict) else None
        if not isinstance(ref, str) or not re.fullmatch(r"[a-z]{20}", ref):
            raise ValueError(f"[remotes.{remote}] の project_id が20文字の英小文字ではありません: {path}")
        refs[remote] = ref
    if refs["production"] == refs["preview"]:
        raise ValueError(f"本番とプレビューの project_id が同じです: {path}")
    return refs


def main(arguments: list[str]) -> int:
    if len(arguments) not in (1, 2) or arguments[0] not in REMOTES:
        print(__doc__, file=sys.stderr)
        return 2
    path = Path(arguments[1]) if len(arguments) == 2 else DEFAULT_CONFIG
    try:
        refs = read_refs(path)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    print(refs[arguments[0]])
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
