# -*- coding: utf-8 -*-
"""Проверка окружения: Python, PyTorch, CUDA, видеопамять, Unsloth, bitsandbytes."""
import platform
import shutil
import subprocess

print("ОС:      ", platform.platform())
print("Python:  ", platform.python_version())

try:
    import torch
    print("PyTorch: ", torch.__version__)
    print("CUDA:    ", torch.version.cuda, "| доступна:", torch.cuda.is_available())
    if torch.cuda.is_available():
        free, total = torch.cuda.mem_get_info()
        print("GPU:     ", torch.cuda.get_device_name(0))
        print(f"VRAM:     свободно {free/2**30:.2f} ГБ из {total/2**30:.2f} ГБ")
        print("bf16:    ", torch.cuda.is_bf16_supported())
except Exception as e:
    print("PyTorch не работает:", e)

for name in ("unsloth", "transformers", "peft", "bitsandbytes", "accelerate", "trl", "datasets"):
    try:
        mod = __import__(name)
        print(f"{name:14s} {getattr(mod, '__version__', 'ок')}")
    except Exception as e:
        print(f"{name:14s} НЕ УСТАНОВЛЕН ({e})")

print("Ollama:  ", shutil.which("ollama") or "не установлена")
try:
    print(subprocess.run(["ollama", "--version"], capture_output=True, text=True).stdout.strip())
except Exception:
    pass
