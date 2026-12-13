# -*- coding: utf-8 -*-
"""
Пример: свой чат-бот на Python поверх локальной модели в Ollama.
Запуск:  .venv\\Scripts\\python.exe examples\\ollama_chat.py
Нужен только пакет requests (ставится вместе с unsloth) или стандартный urllib.

Модель должна быть создана:  ollama create nora -f gguf\\Modelfile
"""
import base64
import json
import urllib.request

OLLAMA = "http://localhost:11434"


def chat(messages, model="nora"):
    body = json.dumps({
        "model": model,
        "messages": messages,
        "stream": False,
        "options": {"temperature": 0.7, "top_p": 0.8, "num_ctx": 8192},
    }).encode("utf-8")
    req = urllib.request.Request(
        f"{OLLAMA}/api/chat",
        data=body,
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=600) as resp:
        return json.loads(resp.read().decode("utf-8"))["message"]["content"]


def ask(image_path=None, question="Что на картинке?"):
    msg = {"role": "user", "content": question}
    if image_path:
        with open(image_path, "rb") as f:
            msg["images"] = [base64.b64encode(f.read()).decode("ascii")]
    return chat([msg])


if __name__ == "__main__":
    print(chat([{"role": "user", "content": "Привет! Напиши короткую змейку на JS."}]))
    # print(ask("data/images/red_circle.png", "Что изображено?"))
