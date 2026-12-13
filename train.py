# -*- coding: utf-8 -*-
"""
QLoRA-дообучение Qwen3-VL-4B-Instruct на видеокарте 8 ГБ (RTX 4060).

Запуск из папки qwen-local:
    .venv\\Scripts\\python.exe train.py

Что происходит:
  1) первый запуск скачает базовую модель (~3.5 ГБ, 4-битная версия Unsloth)
  2) читаются все *.jsonl из папки data/  (текстовые и "зрячие" примеры)
  3) идёт обучение, результат — LoRA-адаптер (~50-100 МБ) в папку lora_model

Правишь данные — просто редактируй data/*.jsonl и запускай снова.
"""
import os
from pathlib import Path

import json

import torch
from PIL import Image

# ----------------------- НАСТРОЙКИ (можно менять) -----------------------
# Любое значение можно переопределить переменной окружения, например:
#   $env:MAX_STEPS=2; .venv\Scripts\python.exe train.py
MODEL_NAME = "unsloth/Qwen3-VL-4B-Instruct-unsloth-bnb-4bit"
MAX_SEQ_LENGTH = int(os.environ.get("MAX_SEQ_LENGTH", "1536"))  # 1024 если не хватит VRAM
MAX_STEPS = int(os.environ.get("MAX_STEPS", "360"))  # ~4 эпохи на текущих данных (~6 минут)
BATCH_SIZE = int(os.environ.get("BATCH_SIZE", "1"))  # 1 — безопасно для 8 ГБ; 2 если хватает
GRAD_ACCUM = int(os.environ.get("GRAD_ACCUM", "2"))  # "виртуальный" батч = 1 * 2 = 2
LEARNING_RATE = float(os.environ.get("LEARNING_RATE", "1e-4"))
LORA_R = int(os.environ.get("LORA_R", "128"))        # размер LoRA; 64 если мало памяти
TRAIN_VISION_LAYERS = os.environ.get("TRAIN_VISION_LAYERS", "1") == "1"  # False = только текст
LIMIT = int(os.environ.get("LIMIT", "0"))            # 0 = все примеры (для тестов: 4)
# -----------------------------------------------------------------------

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
OUT_LORA = BASE_DIR / "lora_model"
OUT_CKPT = BASE_DIR / "outputs"

if torch.cuda.is_available():
    free, total = torch.cuda.mem_get_info()
    print(f"GPU: {torch.cuda.get_device_name(0)} | свободно {free/2**30:.1f} / {total/2**30:.1f} ГБ")

# Unsloth в разных версиях называет класс по-разному — поддерживаем оба варианта.
try:
    from unsloth import FastVisionModel
except ImportError:  # новые версии Unsloth
    from unsloth import FastModel as FastVisionModel

from unsloth import is_bfloat16_supported
from unsloth.trainer import UnslothVisionDataCollator
from trl import SFTTrainer, SFTConfig


# ----------------------- 1. Загрузка модели -----------------------
model, tokenizer = FastVisionModel.from_pretrained(
    model_name=MODEL_NAME,
    max_seq_length=MAX_SEQ_LENGTH,
    load_in_4bit=True,          # 4-бит = QLoRA, главный способ влезть в 8 ГБ
)

model = FastVisionModel.get_peft_model(
    model,
    finetune_vision_layers=TRAIN_VISION_LAYERS,
    finetune_language_layers=True,
    finetune_attention_modules=True,
    finetune_mlp_modules=True,
    r=LORA_R,
    lora_alpha=LORA_R,
    lora_dropout=0.0,
    bias="none",
    random_state=3407,
    use_rslora=False,
    use_gradient_checkpointing="unsloth",   # экономит VRAM, учит дольше контекст
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj",
                    "gate_proj", "up_proj", "down_proj"],
)


# ----------------------- 2. Подготовка данных -----------------------
def normalize(sample):
    """Приводим пример к формату сообщений Unsloth: content всегда список частей."""
    messages = []
    for m in sample["messages"]:
        content = m["content"]
        if isinstance(content, str):
            content = [{"type": "text", "text": content}]
        else:
            content = [dict(part) for part in content]
            for part in content:
                if part.get("type") == "image" and isinstance(part["image"], str):
                    path = BASE_DIR / part["image"]
                    part["image"] = Image.open(path).convert("RGB")
        messages.append({"role": m["role"], "content": content})
    return {"messages": messages}


DATA_GLOB = os.environ.get("DATA_GLOB", "*.jsonl")   # можно обучать на одном файле
files = sorted(str(p) for p in DATA_DIR.glob(DATA_GLOB))
if not files:
    raise SystemExit("Нет файлов data/*.jsonl — добавь данные для обучения (пример в data/train.jsonl)")

# Читаем JSONL вручную: так можно смешивать текстовые и «зрячие» примеры в одном датасете
raw = []
for path in files:
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                raw.append(json.loads(line))

if LIMIT:
    raw = raw[:LIMIT]

dataset = [normalize(sample) for sample in raw]
print(f"Примеров в датасете: {len(dataset)}  из файлов: {[Path(f).name for f in files]}")

# ----------------------- 3. Обучение -----------------------
trainer = SFTTrainer(
    model=model,
    tokenizer=tokenizer,
    data_collator=UnslothVisionDataCollator(model, tokenizer),
    train_dataset=dataset,
    args=SFTConfig(
        output_dir=str(OUT_CKPT),
        per_device_train_batch_size=BATCH_SIZE,
        gradient_accumulation_steps=GRAD_ACCUM,
        warmup_steps=5,
        max_steps=MAX_STEPS,
        learning_rate=LEARNING_RATE,
        logging_steps=1,
        optim="adamw_8bit",
        weight_decay=0.01,
        lr_scheduler_type="linear",
        seed=3407,
        fp16=not is_bfloat16_supported(),
        bf16=is_bfloat16_supported(),
        report_to="none",
        remove_unused_columns=False,
        dataset_text_field="",
        dataset_kwargs={"skip_prepare_dataset": True},
        max_length=MAX_SEQ_LENGTH,
    ),
)

trainer.train()

# ----------------------- 4. Сохранение адаптера -----------------------
model.save_pretrained(str(OUT_LORA))
tokenizer.save_pretrained(str(OUT_LORA))
print(f"\nГотово! LoRA-адаптер сохранён в: {OUT_LORA}")
print("Проверить:  .venv\\Scripts\\python.exe chat.py")
print("Собрать GGUF для Ollama:  .venv\\Scripts\\python.exe export_gguf.py")
