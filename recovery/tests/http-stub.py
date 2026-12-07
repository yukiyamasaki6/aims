#!/usr/bin/env python3
"""verify-tools.shのHTTPのスタブ。127.0.0.1だけで待ち受け、外部へは接続しない。

偽のcurlが https://<ホスト>/<経路> を http://127.0.0.1:<port>/<ホスト>/<経路> へ書き換えて送る。
応答は、場面のファイル(<場面>/http.json。{"<ホスト>": "<種類>"})を要求のたびに読んで決める。
  stop         Data API(/rest/)は503・PGRST002、認証の入口は200(Data APIを無効にした状態)
  keyrejected  全て401・Unregistered API key(公開キーを削除した状態)
  running      表とRPCは42501、認証の入口は200、スキーマの要求はPGRST106でhintがpublicだけ(稼働)
  file:<パス>  そのファイルの内容を返す
場面に無いホストへの要求は、記録して応答せずに切る(接続の失敗と同じ扱い。接続先の取り違えを既定の応答で通さない)。
受けた要求は、ホスト、メソッド、経路だけを1行のJSONで記録する(ヘッダーの値と本文は書かない)。

使い方: http-stub.py <port> <場面のディレクトリ> <記録のファイル>
"""
import json
import pathlib
import sys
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
        with open(log_path, "a") as log:
            log.write(json.dumps({"host": host, "method": self.command, "path": path.split("?")[0], "known": kind is not None}) + "\n")
        if kind is None:
            self.close_connection = True
            return
        status, body, content_type = 200, b"{}", "application/json"
        is_auth = path.startswith("/auth/v1/")
        if kind == "stop":
            if not is_auth:
                status, body = 503, json.dumps({"code": "PGRST002", "message": "x"}).encode()
        elif kind == "keyrejected":
            status, body = 401, json.dumps({"message": "Unregistered API key"}).encode()
        elif kind == "running":
            if is_auth:
                pass
            elif "Accept-Profile" in self.headers:
                status, body = 406, json.dumps({"code": "PGRST106", "message": "Invalid schema: x_schema_check",
                                                "hint": "Only the following schemas are exposed: public"}).encode()
            else:
                status, body = 401, json.dumps({"code": "42501", "message": "permission denied"}).encode()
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
