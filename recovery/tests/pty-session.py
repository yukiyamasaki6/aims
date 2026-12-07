#!/usr/bin/env python3
"""verify-tools.shの擬似端末のセッション。対話のbash(bash --noprofile --norc -i)を1つ開き、操作を1つずつ送る。

操作は、要求のFIFOから1行のJSONで受け、結果を応答のFIFOへ1行のJSONで返す。
  要求: {"run": "<コマンドの1行>", "inputs": ["<入力の1行>", ...], "paste": <入力を1回の書き込みでまとめて送るか>}
        "timeout" で、操作の終わりを待つ秒数を変えられる。{"end": true} はセッションを閉じる。
  応答: {"status": <終了状態。時間切れはnull>, "output": "<画面の出力>", "unsent": <送らなかった入力の数>,
         "stray": <前の操作が読まずに残し、シェルがコマンドとして読んだ入力の行数>}
入力は、操作が端末からの入力を待っている時(出力が改行で終わらずに止まった時か、出力がしばらく無い時)に1行ずつ送る。
操作が終わった後に残った入力は送らない。画面の出力は、記録のファイルにも足す(秘密の値の検査に使う)。

使い方: pty-session.py <作業ディレクトリ> <要求のFIFO> <応答のFIFO> <画面の記録のファイル>
"""
import fcntl
import json
import os
import pty
import re
import select
import struct
import sys
import termios
import time

directory, request_path, response_path, screen_path = sys.argv[1:5]
STEP_TIMEOUT = 90
PROMPT_IDLE = 0.3  # 出力が改行で終わらずに止まった(入力の促しを出して待っている)とみなす秒数
SILENT_IDLE = 3.0  # 促しが改行で終わる場合に、入力を待っているとみなす秒数
MARKER = re.compile(r"@@READY:(\d+):(\d+)@@")

pid, terminal = pty.fork()
if pid == 0:
    os.chdir(directory)
    environment = dict(os.environ, TERM="dumb", PS1="vt$ ", INPUTRC="/dev/null",
                       PROMPT_COMMAND="__vt_prompts=$((${__vt_prompts:-0} + 1))")
    os.execvpe("bash", ["bash", "--noprofile", "--norc", "-i"], environment)


# 端末の幅で行が折り返されないようにする。
fcntl.ioctl(terminal, termios.TIOCSWINSZ, struct.pack("HHHH", 50, 4000, 0, 0))


def read_available(timeout):
    readable, _, _ = select.select([terminal], [], [], timeout)
    if not readable:
        return ""
    try:
        return os.read(terminal, 65536).decode("utf-8", "replace")
    except OSError:
        return ""


def send(text):
    os.write(terminal, text.encode())


def step(command, inputs, paste, timeout):
    """コマンドを送り、終わりの印が出るまで読む。"""
    send(command + "; printf '\\n@@READY:%s:%s@@\\n' \"$?\" \"$__vt_prompts\"\n")
    output, pending = "", list(inputs)
    started = last_output = time.monotonic()
    while True:
        chunk = read_available(0.05)
        now = time.monotonic()
        if chunk:
            output += chunk
            last_output = now
            found = MARKER.search(output)
            if found:
                return int(found.group(1)), int(found.group(2)), output[: found.start()], len(pending)
            continue
        if now - started > timeout:
            send("\x03")
            time.sleep(0.5)
            output += read_available(0.5)
            return None, None, output, len(pending)
        idle = now - last_output
        waiting = (idle >= PROMPT_IDLE and not output.endswith("\n")) or idle >= SILENT_IDLE
        if pending and waiting:
            if paste:
                send("".join(line + "\n" for line in pending))
                pending = []
            else:
                send(pending.pop(0) + "\n")
            last_output = time.monotonic()


def clean(output, command):
    output = output.replace("\r\n", "\n").replace("\r", "\n")
    # 端末が写したコマンドの行(終わりの印を出す部分を含む)を除く。
    lines = output.split("\n")
    lines = [line for line in lines if "@@READY:%s:%s@@" not in line]
    return "\n".join(lines).strip("\n")


previous_prompts = None
with open(request_path) as requests, open(response_path, "w") as responses, open(screen_path, "a") as screen:
    # 最初の促しが出るまで待つ。
    banner = ""
    while "vt$ " not in banner:
        banner += read_available(1.0)
    for line in requests:
        request = json.loads(line)
        ending = request.get("end", False)
        command = ":" if ending else request["run"]
        status, prompts, raw, unsent = step(command, [] if ending else request.get("inputs", []), request.get("paste", False),
                                             request.get("timeout", STEP_TIMEOUT))
        output = clean(raw, command)
        stray = 0
        if prompts is not None and previous_prompts is not None:
            stray = prompts - previous_prompts - 1
        previous_prompts = prompts
        screen.write(f"$ {command}\n{output}\n")
        screen.flush()
        responses.write(json.dumps({"status": status, "output": output, "unsent": unsent, "stray": stray}, ensure_ascii=False) + "\n")
        responses.flush()
        if ending or status is None:
            break
    send("exit\n")
    time.sleep(0.2)
try:
    os.kill(pid, 9)
except OSError:
    pass
os.waitpid(pid, 0)
