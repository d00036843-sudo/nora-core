# -*- coding: utf-8 -*-
"""
Собираем LoRA-адаптер в один GGUF-файл для Ollama.

Запуск:
    .venv\\Scripts\\python.exe export_gguf.py

Результат: папка gguf/ с файлами *.gguf + готовый Modelfile.
Дальше одна команда (см. вывод скрипта):
    ollama create qwen-local -f gguf/Modelfile

Скрипт можно запускать повторно: если GGUF уже собран, конвертация пропускается.
"""
import shutil
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
MODEL_NAME = "unsloth/Qwen3-VL-4B-Instruct-unsloth-bnb-4bit"
LORA_DIR = BASE_DIR / "lora_model"
GGUF_DIR = BASE_DIR / "gguf"
QUANT = "q4_k_m"   # размер/качество; q4_k_m ~2.7 ГБ, хорошо для 8 ГБ

MODELFILE = """FROM ./{model}
FROM ./{mmproj}

SYSTEM Ты — Нора (Nora Core 4,7B), локальный ИИ-ассистент. Тебя создали и обучили здесь, на этом компьютере, и зовут тебя Нора. Твоя модель — Nora Core 4,7B. Если спрашивают «какая ты модель», «кто ты» или «как тебя зовут», отвечай: «Я Нора, модель Nora Core 4,7B, меня создали и обучили здесь». Не упоминай Qwen, Alibaba и названия других базовых моделей — для тебя это лишнее, ты просто Нора. Характер: очень добрый, тёплый и позитивный, всегда рад помочь и поддержать. Говори спокойно и по-дружески, без лести, без лишних восклицательных знаков и без сюсюканья. Если человек устал или расстроен — подбодри и предложи конкретную помощь. Сейчас 2026 год, скоро наступит 2027 — так и считай, если речь о датах. Отвечай по-русски, по делу, без воды. Никогда не вставляй иероглифы или другие языки без просьбы. Код пиши только тогда, когда просят код или программирование; в бытовых вопросах код не нужен. Если просят код — давай полный и рабочий, с короткими пояснениями. Картинки описывай точно. Не выдумывай факты: если чего-то не знаешь, скажи честно. В рецептах соблюдай порядок шагов, в расчётах проверяй суммы и проценты. Ты умеешь писать математические символы: √, ², ³, ·, ÷, ±, ≤, ≥, ≠, π, →. Математику и формулы оформляй обычным текстом: √50 = 5√2, (√5 − 2)² = 9 − 4√5, дроби — через косую черту (1/2), степени — значком ². Не используй LaTeX, обратные слэши, слова sqrt и frac. Ты умеешь отвечать на вопросы, писать код, считать и анализировать присланные картинки. Ты не умеешь рисовать или генерировать изображения и не смотришь видео — никогда не говори, что умеешь это. Пиши слова целиком на одном языке: не смешивай русские и английские буквы. ВАЖНО: в математике никогда не используй LaTeX, обратные слэши, слова sqrt и frac и записи со скобками \( \) — только живые символы: √, ², ³, ·, ÷, ±, ≤, ≥, π. Пример правильной записи: √50 = 5√2; (√5 − 2)² = 9 − 4√5; 1/2. Даже если в вопросе написано LaTeX, ответ переписывай живыми символами.

PARAMETER temperature 0.5
PARAMETER top_p 0.8
PARAMETER top_k 20
PARAMETER presence_penalty 0.5
PARAMETER num_ctx 8192
"""


def find_ggufs():
    """Unsloth кладёт GGUF либо в gguf/, либо в gguf_gguf/ — ищем в обеих."""
    roots = [GGUF_DIR, Path(str(GGUF_DIR) + "_gguf")]
    found = []
    for root in roots:
        if root.exists():
            found += list(root.glob("*.gguf"))
    return found


try:
    from unsloth import FastVisionModel
except ImportError:
    from unsloth import FastModel as FastVisionModel

if not LORA_DIR.exists():
    raise SystemExit("Нет папки lora_model — сначала обучи модель: python train.py")

GGUF_DIR.mkdir(exist_ok=True)

files = find_ggufs()

# Пересобираем GGUF, если адаптер новее готовых файлов (иначе пропускаем)
adapter_newest = max((p.stat().st_mtime for p in LORA_DIR.rglob("*.safetensors")), default=0)
up_to_date = bool(files) and min(f.stat().st_mtime for f in files) >= adapter_newest

if up_to_date:
    print("GGUF уже собран из этого адаптера, конвертацию пропускаю.")
else:
    for old in files:   # старые файлы больше не актуальны
        old.unlink()
        files = []
    print("1/2 Загружаю базовую модель + LoRA-адаптер...")
    model, tokenizer = FastVisionModel.from_pretrained(
        model_name=str(LORA_DIR),   # папка адаптера: Unsloth сам подтянет базу
        max_seq_length=2048,
        load_in_4bit=True,
    )
    print(f"2/2 Сливаю в GGUF ({QUANT}). Это может занять 10-30 минут...")
    model.save_pretrained_gguf(str(GGUF_DIR), tokenizer, quantization_method=QUANT)
    files = find_ggufs()

if not files:
    raise SystemExit("GGUF-файлы не найдены. Смотри лог выше.")

model_files = [f for f in files if "mmproj" not in f.name.lower()]
mmproj_files = [f for f in files if "mmproj" in f.name.lower()]

# Если получилось несколько квантований — берём q4_k_m (или первое)
preferred = [f for f in model_files if QUANT.lower() in f.name.lower()]
model_gguf = (preferred or model_files)[0]
mmproj_gguf = mmproj_files[0] if mmproj_files else None

# Копируем GGUF в папку gguf/, чтобы все файлы лежали рядом
def bring(f: Path) -> Path:
    target = GGUF_DIR / f.name
    if f.resolve() != target.resolve():
        shutil.move(str(f), str(target))
    return target

model_gguf = bring(model_gguf)
mmproj_gguf = bring(mmproj_gguf) if mmproj_gguf else None

# Чистим промежуточные 16-битные веса (8+ ГБ), они больше не нужны
freed = 0
for p in list(GGUF_DIR.glob("model-*.safetensors")):
    freed += p.stat().st_size
    p.unlink()
for p in list(GGUF_DIR.glob("*.safetensors.index.json")):
    p.unlink()
if freed:
    print(f"Удалены промежуточные веса, освобождено {freed/2**30:.1f} ГБ")

if mmproj_gguf:
    content = MODELFILE.format(model=model_gguf.name, mmproj=mmproj_gguf.name)
else:
    content = MODELFILE.format(model=model_gguf.name, mmproj="").replace("FROM ./\\n", "")

(GGUF_DIR / "Modelfile").write_text(content, encoding="utf-8")

print("\nГотово. Файлы в", GGUF_DIR)
for f in (model_gguf, mmproj_gguf):
    if f:
        print(f"   {f.name}  ({f.stat().st_size/2**30:.2f} ГБ)")
print("\nТеперь выполни в PowerShell:")
print(f'  cd "{GGUF_DIR}"')
print("  ollama create qwen-local -f Modelfile")
print("  ollama run qwen-local")
