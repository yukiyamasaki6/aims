#!/usr/bin/env python3
"""verify-tools.shの、端末に固有の性質の確認。擬似端末で対話のbashを1つ起動し、手順を順に実行して、観測をJSONで1回返す。

端末のエコー、端末の状態の復元、履歴、操作が読まずに残した入力の扱いは、擬似端末でしか再現できない。
入力は、画面に待つ文字列が出てから送る(固定の待ち時間を使わない)。

使い方: pty-check.py <作業ディレクトリ> <手順のJSONのファイル>   (環境変数は、呼び出し元のものをそのまま渡す)
手順: [{"send": 送る文字列, "wait": 画面に出るまで待つ正規表現}, ...]
標準出力: {"screen": 画面の全文, "steps": [{"matched": 待つ文字列が出たか, "groups": 正規表現の括弧の値, "output": その手順で画面に出た文字列}, ...]}
"""
import json
import os
import pty
import re
import select
import sys
import time

directory, steps_path = sys.argv[1:3]
STEP_TIMEOUT = 20

pid, terminal = pty.fork()
if pid == 0:
    os.chdir(directory)
    # 促し(プロンプト)の回数を数え、操作が残した入力を、シェルがコマンドとして読んだことを見分ける。
    environment = dict(os.environ, TERM="dumb", PS1="vt$ ", INPUTRC="/dev/null",
                       PROMPT_COMMAND="__vt_prompts=$((${__vt_prompts:-0} + 1))")
    os.execvpe("bash", ["bash", "--noprofile", "--norc", "-i"], environment)


def read_until(pattern, screen, start):
    """画面の start より後ろに pattern が出るまで読む。出なければ None。"""
    deadline = time.monotonic() + STEP_TIMEOUT
    while True:
        found = re.search(pattern, screen[0][start:])
        if found:
            return found
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([terminal], [], [], remaining)[0]:
            return None
        try:
            screen[0] += os.read(terminal, 65536).decode("utf-8", "replace").replace("\r\n", "\n")
        except OSError:
            return None


screen, results = [""], []
read_until(r"vt\$ ", screen, 0)
with open(steps_path, encoding="utf-8") as steps_file:
    steps = json.load(steps_file)
for step in steps:
    start = len(screen[0])
    os.write(terminal, step["send"].encode())
    found = read_until(step["wait"], screen, start)
    results.append({"matched": found is not None, "groups": list(found.groups()) if found else [], "output": screen[0][start:]})
    if found is None:
        break
# 終わらせる。操作の途中で止まっていても、待ち続けない。
os.write(terminal, b"\x03exit\n")
deadline = time.monotonic() + 5
exited = False
while not exited and time.monotonic() < deadline:
    if select.select([terminal], [], [], 0.1)[0]:
        try:
            os.read(terminal, 65536)
        except OSError:
            pass
    exited = os.waitpid(pid, os.WNOHANG)[0] != 0
if not exited:
    os.kill(pid, 9)
    os.waitpid(pid, 0)
json.dump({"screen": screen[0], "steps": results}, sys.stdout, ensure_ascii=False)
