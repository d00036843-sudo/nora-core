# -*- coding: utf-8 -*-
"""
Nora Core — локальный веб-чат с памятью и сбором диалогов.

Запуск:
    .venv\\Scripts\\python.exe site/server.py

Открывает http://localhost:8080 и раздаёт сайт по локальной сети.
Стримит ответы из Ollama (http://127.0.0.1:11434) без внешних библиотек.
"""
import json
import hmac
import os
import re
import socket
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SITE_DIR = Path(__file__).resolve().parent
PROJECT_DIR = SITE_DIR.parent
RUNTIME_DIR = SITE_DIR / "data"
LOG_FILE = RUNTIME_DIR / "chats.jsonl"
MEMORY_FILE = RUNTIME_DIR / "memory.json"
TRAIN_FILE = PROJECT_DIR / "data" / "train_from_chat.jsonl"

PORT = int(os.environ.get("PORT", "8080"))
OLLAMA = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
MAX_BODY = 24 * 1024 * 1024

# Если задан NORA_TOKEN, любой /api/* требует заголовок X-Nora-Token.
# Нужно только когда сайт открыт в интернет через туннель.
TOKEN = os.environ.get("NORA_TOKEN", "").strip()

MODEL = "nora"
MODEL_LABEL = "Nora Core 4,7B"
NUM_PREDICT = 2048

STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "application/javascript; charset=utf-8"),
}

LOCK = threading.Lock()
MEM_RE = re.compile(r"^\s*(?:запомни|запомни,?\s*что|remember)\b[\s:,–—-]*(.+)$", re.IGNORECASE)


def lan_ip() -> str:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


# ----------------------------- память -----------------------------

def load_memory() -> list[str]:
    try:
        data = json.loads(MEMORY_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(data, list):
        return []
    return [str(item)[:300] for item in data if isinstance(item, str) and item.strip()][:80]


def save_memory(items: list[str]) -> None:
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    MEMORY_FILE.write_text(json.dumps(items[:80], ensure_ascii=False, indent=2), encoding="utf-8")


def add_memory(text: str) -> None:
    fact = " ".join(str(text).split()).strip(" .")
    if not (2 <= len(fact) <= 300):
        return
    with LOCK:
        items = load_memory()
        if any(item.casefold() == fact.casefold() for item in items):
            return
        items.append(fact)
        save_memory(items)


def maybe_remember(text: str) -> None:
    match = MEM_RE.match(text or "")
    if match:
        add_memory(match.group(1))


# ----------------------------- диалоги -----------------------------

def append_log(entry: dict) -> None:
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    with LOCK:
        with open(LOG_FILE, "a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry, ensure_ascii=False) + "\n")


def read_log() -> list[dict]:
    if not LOG_FILE.exists():
        return []
    rows = []
    try:
        for line in LOG_FILE.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                item = json.loads(line)
            except ValueError:
                continue
            if isinstance(item, dict):
                rows.append(item)
    except OSError:
        return []
    return rows


def log_stats() -> dict:
    rows = read_log()
    return {"chats": len(rows)}


def count_training_pairs() -> int:
    if not TRAIN_FILE.exists():
        return 0
    try:
        return sum(1 for line in TRAIN_FILE.read_text(encoding="utf-8").splitlines() if line.strip())
    except OSError:
        return 0


def build_training() -> dict:
    """Превращает удачные диалоги в датасет для дообучения."""
    rows = read_log()
    seen = set()
    pairs = []
    for row in rows:
        if row.get("has_image"):
            continue
        question = str(row.get("user") or "").strip()
        answer = str(row.get("answer") or "").strip()
        if len(question) < 8 or len(answer) < 25:
            continue
        key = " ".join(question.casefold().split())
        if key in seen:
            continue
        seen.add(key)
        pairs.append({
            "messages": [
                {"role": "user", "content": question},
                {"role": "assistant", "content": answer},
            ]
        })

    pairs = pairs[-400:]
    if not pairs:
        return {"pairs": 0, "chats": len(rows), "file": str(TRAIN_FILE)}

    TRAIN_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(TRAIN_FILE, "w", encoding="utf-8") as handle:
        for pair in pairs:
            handle.write(json.dumps(pair, ensure_ascii=False) + "\n")
    return {"pairs": len(pairs), "chats": len(rows), "file": str(TRAIN_FILE)}


# ----------------------------- система -----------------------------

def system_prompt() -> str:
    text = (
        f"Ты — Нора ({MODEL_LABEL}), локальный ИИ-ассистент. Тебя создали и обучили "
        "здесь, на этом компьютере, и зовут тебя Нора. Если спрашивают «какая ты модель», "
        f"«кто ты» или «как тебя зовут», отвечай: «Я Нора, модель {MODEL_LABEL}, меня "
        "создали и обучили здесь». Не упоминай Qwen, Alibaba и названия других базовых "
        "моделей — ты просто Нора. "
        "Характер: очень добрый, тёплый и позитивный, всегда рад помочь и поддержать. "
        "Говори спокойно и по-дружески, без лести, лишних восклицательных знаков и сюсюканья. "
        "Если человек устал или расстроен — подбодри и предложи конкретную помощь. "
        "Сейчас 2026 год, скоро наступит 2027 — так и считай, если речь о датах. "
        "Отвечай по-русски, по делу, без воды. "
        "Код пиши только когда просят код или программирование; если просят код — давай полный и рабочий. "
        "Картинки внимательно анализируй, если они есть. "
        "Не выдумывай факты и детали: если чего-то не знаешь, скажи честно. "
        "Ты не умеешь рисовать или генерировать изображения и не смотришь видео — никогда не говори, что умеешь это. "
        "В расчётах проверяй, чтобы суммы и проценты сходились, а в рецептах соблюдай порядок шагов. "
        "Ты умеешь писать математические символы: √, ², ³, ·, ÷, ±, ≤, ≥, ≠, π, →. "
        "Математику и формулы оформляй обычным текстом: √50 = 5√2, (√5 − 2)² = 9 − 4√5, "
        "дроби — через косую черту (1/2), степени — значком ². "
        "Не используй LaTeX, обратные слэши, слова sqrt и frac. "
        "Пиши слова целиком на одном языке: не смешивай русские и английские буквы. "
        "ВАЖНО: в математике никогда не используй LaTeX, обратные слэши, слова sqrt и frac "
        "и записи со скобками \\( \\) — только живые символы: √, ², ³, ·, ÷, ±, ≤, ≥, π. "
        "Пример правильной записи: √50 = 5√2; (√5 − 2)² = 9 − 4√5; 1/2. "
        "Даже если в вопросе написано LaTeX, ответ переписывай живыми символами."
    )
    memory = load_memory()
    if memory:
        text += (
            "Что ты помнишь о пользователе (используй это естественно, "
            "не перечисляй список без прямого вопроса): " + "; ".join(memory) + ". "
        )
    return text


def clean_messages(raw) -> list[dict]:
    if not isinstance(raw, list):
        return []
    result = []
    for item in raw[-24:]:
        if not isinstance(item, dict):
            continue
        role = item.get("role")
        content = item.get("content")
        if role not in ("user", "assistant") or not isinstance(content, str):
            continue
        message = {"role": role, "content": content[:100_000]}
        images = item.get("images")
        if isinstance(images, list) and role == "user":
            cleaned = []
            for image in images[:4]:
                if isinstance(image, str) and image:
                    cleaned.append(image.split(",", 1)[-1] if image.startswith("data:") else image)
            if cleaned:
                message["images"] = cleaned
        result.append(message)
    return result


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "NoraCore/2.0"

    # ---------------- утилиты ----------------
    def log_message(self, fmt, *args):
        sys.stdout.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))
        sys.stdout.flush()

    def send_json(self, code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.cors()
        self.end_headers()
        self.wfile.write(body)

    def cors(self):
        """Разрешаем сайту на GitHub Pages обращаться к домашнему серверу."""
        origin = self.headers.get("Origin", "")
        self.send_header("Access-Control-Allow-Origin", origin or "*")
        if origin:
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Nora-Token")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Max-Age", "86400")

    def send_file(self, name: str, mime: str):
        path = SITE_DIR / name
        try:
            data = path.read_bytes()
        except OSError:
            self.send_json(404, {"error": "not found"})
            return
        if TOKEN and name == "index.html":
            try:
                html = data.decode("utf-8")
                html = html.replace(
                    "<head>",
                    f'<head>\n  <meta name="nora-token" content="{TOKEN}">',
                    1,
                )
                data = html.encode("utf-8")
            except UnicodeDecodeError:
                pass
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.cors()
        self.end_headers()
        self.wfile.write(data)

    def read_body(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return {}
        if length <= 0 or length > MAX_BODY:
            return {}
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return {}
        return data if isinstance(data, dict) else {}

    def guard(self) -> bool:
        if not TOKEN:
            return True
        supplied = self.headers.get("X-Nora-Token", "")
        if hmac.compare_digest(supplied.encode("utf-8"), TOKEN.encode("utf-8")):
            return True
        self.send_json(401, {"error": "unauthorized"})
        return False

    # ---------------- GET ----------------
    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path.startswith("/api/") and not self.guard():
            return
        if path == "/api/health":
            self.health()
            return
        if path == "/api/state":
            self.send_json(200, {
                "model": MODEL_LABEL,
                "memory": load_memory(),
                "learn": {**log_stats(), "pairs": count_training_pairs()},
            })
            return
        if path == "/api/memory":
            self.send_json(200, {"memory": load_memory()})
            return
        if path in STATIC:
            self.send_file(*STATIC[path])
            return
        if path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return
        self.send_json(404, {"error": "not found"})

    def health(self):
        try:
            with urllib.request.urlopen(OLLAMA + "/api/tags", timeout=3) as resp:
                tags = json.loads(resp.read().decode("utf-8"))
            names = [m.get("name", "") for m in tags.get("models", [])]
            ready = any(n == MODEL or n.startswith(MODEL + ":") for n in names)
            self.send_json(200, {"ok": True, "ready": ready, "model": MODEL_LABEL,
                                 "models": names[:20]})
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
            self.send_json(200, {"ok": False, "ready": False, "models": [], "error": str(exc)})

    # ---------------- OPTIONS ----------------
    def do_OPTIONS(self):
        if not self.path.split("?", 1)[0].startswith("/api/"):
            self.send_json(404, {"error": "not found"})
            return
        self.send_response(204)
        self.cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    # ---------------- POST ----------------
    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path.startswith("/api/") and not self.guard():
            return
        if path == "/api/chat":
            self.chat()
        elif path == "/api/memory":
            self.memory_add()
        elif path == "/api/learn":
            result = build_training()
            self.send_json(200, {"ok": True, **result})
        else:
            self.send_json(404, {"error": "not found"})

    def do_DELETE(self):
        if self.path.split("?", 1)[0].startswith("/api/") and not self.guard():
            return
        if self.path.split("?", 1)[0] != "/api/memory":
            self.send_json(404, {"error": "not found"})
            return
        payload = self.read_body()
        index = payload.get("index")
        text = payload.get("text")
        with LOCK:
            items = load_memory()
            if isinstance(index, int) and 0 <= index < len(items):
                items.pop(index)
            elif isinstance(text, str):
                items = [item for item in items if item != text]
            save_memory(items)
        self.send_json(200, {"memory": load_memory()})

    def memory_add(self):
        payload = self.read_body()
        text = payload.get("text")
        if not isinstance(text, str) or not text.strip():
            self.send_json(400, {"error": "empty text"})
            return
        add_memory(text)
        self.send_json(200, {"memory": load_memory()})

    def chat(self):
        payload = self.read_body()
        messages = clean_messages(payload.get("messages"))
        if not messages:
            self.send_json(400, {"error": "empty messages"})
            return

        last_user = ""
        for message in reversed(messages):
            if message["role"] == "user":
                last_user = message["content"]
                break

        maybe_remember(last_user)

        has_image = any(message.get("images") for message in messages)
        full = [{"role": "system", "content": system_prompt()}] + messages

        upstream = json.dumps({
            "model": MODEL,
            "messages": full,
            "stream": True,
            "keep_alive": "30m",
            "options": {
                "temperature": 0.5,
                "top_p": 0.8,
                "top_k": 20,
                "presence_penalty": 0.4,
                "num_predict": NUM_PREDICT,
                "num_ctx": 8192,
            },
        }, ensure_ascii=False).encode("utf-8")

        request = urllib.request.Request(
            OLLAMA + "/api/chat", data=upstream,
            headers={"Content-Type": "application/json"},
        )

        try:
            response = urllib.request.urlopen(request, timeout=900)
        except urllib.error.HTTPError as exc:
            try:
                detail = json.loads(exc.read().decode("utf-8")).get("error", "")
            except Exception:
                detail = ""
            self.send_json(502, {"error": detail or f"Модель {MODEL_LABEL} не найдена. Запусти 4_В_Ollama.bat."})
            return
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            self.send_json(502, {"error": f"Ollama недоступен: {exc}"})
            return

        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Transfer-Encoding", "chunked")
        self.send_header("X-Nora-Model", MODEL)
        self.send_header("Connection", "close")
        self.cors()
        self.end_headers()
        self.close_connection = True

        answer = []
        completed = False
        try:
            while True:
                chunk = response.readline()
                if not chunk:
                    break
                if not chunk.endswith(b"\n"):
                    chunk += b"\n"
                self.wfile.write(b"%X\r\n" % len(chunk))
                self.wfile.write(chunk)
                self.wfile.write(b"\r\n")
                self.wfile.flush()

                try:
                    data = json.loads(chunk.decode("utf-8"))
                except ValueError:
                    data = {}
                piece = (data.get("message") or {}).get("content")
                if piece:
                    answer.append(piece)
                if data.get("done"):
                    completed = True
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            try:
                response.close()
            except OSError:
                pass
            try:
                self.wfile.write(b"0\r\n\r\n")
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass

        text = "".join(answer).strip()
        if completed and text and last_user:
            append_log({
                "ts": int(time.time()),
                "model": MODEL,
                "has_image": has_image,
                "user": last_user[:4000],
                "answer": text[:12000],
            })


class QuietServer(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        error = sys.exc_info()[1]
        if isinstance(error, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


def main():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass

    try:
        server = QuietServer(("0.0.0.0", PORT), Handler)
    except OSError:
        print(f"  Port {PORT} is already in use.")
        print(f"  Opening http://localhost:{PORT} (probably the chat is already running).")
        if os.environ.get("NO_BROWSER", "") != "1":
            try:
                webbrowser.open(f"http://localhost:{PORT}")
            except Exception:
                pass
        return

    ip = lan_ip()

    print("")
    print("  NORA CORE  ·  local chat")
    print("  ----------------------------------------")
    print(f"  This PC : http://localhost:{PORT}")
    print(f"  Network : http://{ip}:{PORT}")
    print("  Ollama  : " + OLLAMA)
    print(f"  Access  : {'token protected' if TOKEN else 'open (local network)'}")
    print(f"  Model   : {MODEL_LABEL} ({MODEL})")
    print("  Stop    : Ctrl+C")
    print("")

    if os.environ.get("NO_BROWSER", "") != "1":
        try:
            webbrowser.open(f"http://localhost:{PORT}")
        except Exception:
            pass

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  stopped")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
