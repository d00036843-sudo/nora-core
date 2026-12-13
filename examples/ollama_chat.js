// Пример: свой чат-бот на JS поверх локальной модели в Ollama.
// Запуск:  node ollama_chat.js
// Нужен Node.js 18+ (встроенный fetch). Модель: сначала `ollama create nora -f gguf/Modelfile`

const OLLAMA = "http://localhost:11434";

async function chat(messages) {
  const res = await fetch(`${OLLAMA}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "nora",   // или "qwen3-vl:4b"
      messages,
      stream: false,
      options: { temperature: 0.7, top_p: 0.8, num_ctx: 8192 },
    }),
  });
  if (!res.ok) throw new Error(await res.text());
  const data = await res.json();
  return data.message.content;
}

const history = [
  { role: "system", content: "Ты — дружелюбный помощник. Отвечай по-русски, код давай с пояснениями." },
];

const questions = [
  "Привет! Кто ты?",
  "Напиши игру змейка на HTML/JS, полный код в одном файле.",
];

for (const q of questions) {
  history.push({ role: "user", content: q });
  const answer = await chat(history);
  console.log(`\nВы: ${q}\nМодель: ${answer}`);
  history.push({ role: "assistant", content: answer });
}

// --- Как отправить картинку (vision) ---
// import fs from "node:fs";
// const b64 = fs.readFileSync("photo.jpg").toString("base64");
// const answer = await chat([{ role: "user", content: "Что на фото?", images: [b64] }]);
