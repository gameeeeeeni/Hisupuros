#!/usr/bin/env python3
"""同窓会名簿アプリ（試作）- Python標準ライブラリのみで動く小さなサーバー。

使い方:
    python3 app.py            # http://127.0.0.1:8765/ で起動
    python3 app.py --port 9000 --host 0.0.0.0

- index.html を配信し、名簿は同じフォルダの roster.json に保存する。
- API:
    GET  /api/members  -> {"members": [...]}
    PUT  /api/members  -> {"members": [...]} を受け取り roster.json へ保存
- roster.json が無い場合はダミーデータで初期化する。
- 実在の個人情報を入れる場合は、公開サーバーに置かず、編集できる人を
  絞ること（この試作にはログイン機能はない）。
"""
import argparse
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
INDEX_PATH = os.path.join(BASE_DIR, "index.html")
DATA_PATH = os.path.join(BASE_DIR, "roster.json")
LOCK = threading.Lock()

DUMMY = [
    ("ダミー 太郎", "3年1組", "出席", 5000, "支払済", "幹事"),
    ("ダミー 花子", "3年1組", "出席", 5000, "支払済", ""),
    ("サンプル 次郎", "3年1組", "未回答", 5000, "未払い", "連絡待ち"),
    ("サンプル さくら", "3年1組", "欠席", 0, "未払い", "遠方のため"),
    ("テスト 三郎", "3年2組", "出席", 5000, "未払い", "当日払い希望"),
    ("テスト ゆき", "3年2組", "出席", 5000, "支払済", ""),
    ("見本 四郎", "3年2組", "未回答", 5000, "未払い", ""),
    ("見本 あおい", "3年2組", "出席", 5000, "支払済", "二次会も参加"),
    ("仮名 五郎", "3年3組", "欠席", 0, "未払い", "仕事の都合"),
    ("仮名 めい", "3年3組", "出席", 5000, "支払済", ""),
    ("例示 六郎", "3年3組", "出席", 5000, "未払い", ""),
    ("例示 りん", "3年3組", "未回答", 5000, "未払い", "LINE未読"),
    ("ダミー 七郎", "3年4組", "出席", 5000, "支払済", "受付担当"),
    ("ダミー なな", "3年4組", "出席", 5000, "支払済", ""),
    ("サンプル 八郎", "3年4組", "未回答", 5000, "未払い", ""),
    ("サンプル はな", "3年4組", "欠席", 0, "未払い", ""),
    ("テスト 九郎", "3年5組", "出席", 5000, "未払い", ""),
    ("テスト きく", "3年5組", "出席", 5000, "支払済", "写真担当"),
    ("見本 十郎", "3年5組", "未回答", 5000, "未払い", "住所不明"),
    ("見本 もも", "3年5組", "出席", 5000, "支払済", ""),
]

FIELDS = ("id", "name", "klass", "attend", "fee", "paid", "memo",
          "updatedBy", "updatedAt")


def seed_members():
    return [
        {"id": "m%d" % (i + 1), "name": name, "klass": klass,
         "attend": attend, "fee": fee, "paid": paid, "memo": memo,
         "updatedBy": "デモ", "updatedAt": ""}
        for i, (name, klass, attend, fee, paid, memo) in enumerate(DUMMY)
    ]


def load_members():
    if os.path.exists(DATA_PATH):
        with open(DATA_PATH, encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("members"), list):
            return data["members"]
    return seed_members()


def save_members(members):
    tmp = DATA_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"members": members}, f, ensure_ascii=False, indent=2)
    os.replace(tmp, DATA_PATH)


def clean_members(raw):
    """受け取った名簿を既知の項目だけに絞る（型も最低限そろえる）。"""
    cleaned = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        member = {}
        for field in FIELDS:
            value = item.get(field, "")
            member[field] = value if isinstance(value, (str, int, float)) else ""
        try:
            member["fee"] = int(member["fee"] or 0)
        except (TypeError, ValueError):
            member["fee"] = 0
        if member["name"]:
            cleaned.append(member)
    return cleaned


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body, content_type):
        data = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path in ("/", "/index.html"):
            with open(INDEX_PATH, encoding="utf-8") as f:
                self._send(200, f.read(), "text/html; charset=utf-8")
        elif self.path == "/api/members":
            with LOCK:
                members = load_members()
            self._send(200, json.dumps({"members": members},
                                        ensure_ascii=False),
                       "application/json; charset=utf-8")
        else:
            self._send(404, "not found", "text/plain; charset=utf-8")

    def do_PUT(self):
        if self.path != "/api/members":
            self._send(404, "not found", "text/plain; charset=utf-8")
            return
        length = int(self.headers.get("Content-Length") or 0)
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            members = clean_members(payload["members"])
        except (ValueError, KeyError, TypeError):
            self._send(400, json.dumps({"ok": False, "error": "bad json"}),
                       "application/json; charset=utf-8")
            return
        with LOCK:
            save_members(members)
        self._send(200, json.dumps({"ok": True, "count": len(members)}),
                   "application/json; charset=utf-8")

    def log_message(self, fmt, *args):
        print("%s - %s" % (self.address_string(), fmt % args))


def main():
    parser = argparse.ArgumentParser(description="同窓会名簿アプリ（試作）")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print("同窓会名簿アプリ: http://%s:%d/  (Ctrl+Cで停止)"
          % (args.host, args.port))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
