#!/usr/bin/env python3
"""復旧の検証(verify-tools.sh、verify-checks.sh)のHTTPのスタブ。127.0.0.1だけで待ち受け、外部へは接続しない。

要求は http://127.0.0.1:<port>/<ホスト>/<経路> の形で受ける(verify-tools.shでは、偽のcurlが https://<ホスト>/<経路> を書き換えて送る)。
応答は、場面のファイル(<場面>/http.json。{"<ホスト>": "<種類>"})を要求のたびに読んで決める。応答の形は、観測したSupabaseの応答である。
  stop          Data API(/rest/)は503・PGRST002、認証の入口は200(Data APIを無効にした状態)
  stopcode      stopのうち、Data APIのcodeだけを別(PGRST001)にした応答(別の原因の503)
  stop404       stopのうち、Data APIのHTTPの状態だけを404にした応答
  slow          表の読み取り(/rest/v1/rounds)だけ16秒待ってから200、ほかはstopと同じ(時間切れ)
  echo          全て400で、受け取った公開キーを本文のmessageへ埋め込む(本文を出力へ写さないことの確かめ)
  keyrejected   全て401・Unregistered API key(公開キーを削除した状態)
  authmessage   keyrejectedのうち、認証の入口だけを別のmessage(Invalid API key)にした応答
  running       表とRPCは42501、認証の入口は200、スキーマの要求はPGRST106でhintがpublicだけ(稼働)
  runningextra  runningのうち、公開するスキーマにpublicの他がある応答
  ok            全て200(匿名の要求が通る)
  file:<パス>   そのファイルの内容を返す
場面に無いホストへの要求は、記録して応答せずに切る(接続の失敗と同じ扱い。接続先の取り違えを既定の応答で通さない)。
受けた要求は、ホスト、メソッド、経路、公開キーの送り方(apikeyのヘッダーの値のSHA-256と、Authorizationの有無)だけを
1行のJSONで記録する(ヘッダーの値と本文は書かない)。

使い方: http-stub.py <port> <場面のディレクトリ> <記録のファイル>
"""
import hashlib
import json
import pathlib
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

scene_directory, log_path = pathlib.Path(sys.argv[2]), sys.argv[3]


class Server(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        pass


class Handler(BaseHTTPRequestHandler):
    def respond(self):
        host, _, path = self.path.lstrip("/").partition("/")
        path = "/" + path
        try:
            kinds = json.loads((scene_directory / "http.json").read_text())
        except (OSError, ValueError):
            kinds = {}
        kind = kinds.get(host)
        apikeys = self.headers.get_all("apikey") or []
        with open(log_path, "a") as log:
            log.write(json.dumps({"host": host, "method": self.command, "path": path.split("?")[0], "known": kind is not None,
                                  "apikey_sha": [hashlib.sha256(key.encode()).hexdigest() for key in apikeys],
                                  "authorization": "Authorization" in self.headers}) + "\n")
        if kind is None:
            self.close_connection = True
            return
        status, body, content_type = 200, b"{}", "application/json"
        is_auth = path.startswith("/auth/v1/")
        if kind in ("stop", "stopcode", "stop404", "slow"):
            if kind == "slow" and path.startswith("/rest/v1/rounds"):
                time.sleep(16)
                body = b"[]"
            elif not is_auth:
                status = 404 if kind == "stop404" else 503
                code = "PGRST001" if kind == "stopcode" else "PGRST002"
                body = json.dumps({"code": code, "message": "x"}).encode()
        elif kind == "echo":
            status, body = 400, json.dumps({"code": "PGRST100", "message": " ".join(apikeys)}).encode()
        elif kind in ("keyrejected", "authmessage"):
            message = "Invalid API key" if kind == "authmessage" and is_auth else "Unregistered API key"
            status, body = 401, json.dumps({"message": message}).encode()
        elif kind in ("running", "runningextra"):
            exposed = "public, graphql_public" if kind == "runningextra" else "public"
            if is_auth:
                pass
            elif "Accept-Profile" in self.headers:
                status, body = 406, json.dumps({"code": "PGRST106", "message": "Invalid schema: x_schema_check",
                                                "hint": f"Only the following schemas are exposed: {exposed}"}).encode()
            else:
                status, body = 401, json.dumps({"code": "42501", "message": "permission denied"}).encode()
        elif kind == "ok":
            body = b"[]"
        elif kind.startswith("file:"):
            body, content_type = pathlib.Path(kind[5:]).read_bytes(), "application/octet-stream"
        else:
            status, body = 500, b"{}"
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = do_HEAD = respond

    def log_message(self, *arguments):
        pass


Server(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
