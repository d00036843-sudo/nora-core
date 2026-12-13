# -*- coding: utf-8 -*-
"""
Чат с дообученной моделью (без Ollama, прямо в консоли) — быстрая проверка результата.

Запуск:
    .venv\\Scripts\\python.exe chat.py

Команды в чате:
    /img C:\\path\\to\\photo.jpg   — прикрепить картинку к следующему вопросу
    /exit                         — выйти
"""
from pathlib import Path

import torch
from PIL import Image

BASE_DIR = Path(__file__).resolve().parent
MODEL_NAME = "unsloth/Qwen3-VL-4B-Instruct-unsloth-bnb-4bit"
LORA_DIR = BASE_DIR / "lora_model"

try:
    from unsloth import FastVisionModel
except ImportError:
    from unsloth import FastModel as FastVisionModel

print("Загружаю модель...")
if LORA_DIR.exists():
    # Если есть обученный адаптер — грузим его (Unsloth сам подтянет базовую модель)
    model, tokenizer = FastVisionModel.from_pretrained(
        model_name=str(LORA_DIR),
        max_seq_length=2048,
        load_in_4bit=True,
    )
    print(f"Подключён LoRA-адаптер: {LORA_DIR}")
else:
    model, tokenizer = FastVisionModel.from_pretrained(
        model_name=MODEL_NAME,
        max_seq_length=2048,
        load_in_4bit=True,
    )
    print("LoRA-адаптер не найден — общаемся с базовой моделью.")

FastVisionModel.for_inference(model)

history = []
pending_image = None

while True:
    text = input("\nВы: ").strip()
    if not text:
        continue
    if text == "/exit":
        break
    if text.startswith("/img "):
        pending_image = Image.open(text[5:].strip()).convert("RGB")
        print("[картинка прикреплена]")
        continue

    content = []
    if pending_image is not None:
        content.append({"type": "image"})
    content.append({"type": "text", "text": text})
    history.append({"role": "user", "content": content})

    prompt = tokenizer.apply_chat_template(history, add_generation_prompt=True, tokenize=False)

    if pending_image is not None:
        inputs = tokenizer(pending_image, prompt, add_special_tokens=False, return_tensors="pt").to("cuda")
        pending_image = None
    else:
        inputs = tokenizer(prompt, add_special_tokens=False, return_tensors="pt").to("cuda")

    with torch.no_grad():
        out = model.generate(
            **inputs,
            max_new_tokens=512,
            temperature=0.7,
            top_p=0.8,
            top_k=20,
            do_sample=True,
        )
    answer = tokenizer.decode(out[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True).strip()
    print(f"\nМодель: {answer}")
    history.append({"role": "assistant", "content": [{"type": "text", "text": answer}]})
