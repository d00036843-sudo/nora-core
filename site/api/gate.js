// Прокси для Vercel: браузер видит только адрес сайта,
// настоящий адрес модели и токен лежат в переменных окружения Vercel.
// Обычный CommonJS — Vercel понимает такие функции без настроек.

function sendJson(res, code, payload) {
  res.statusCode = code;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

async function handler(req, res) {
  const upstream = String(process.env.NORA_UPSTREAM || "").replace(/\/+$/, "");
  const token = String(process.env.NORA_TOKEN || "");

  if (!upstream) {
    return sendJson(res, 500, {
      error:
        "NORA_UPSTREAM не задан. Добавь в Vercel адрес туннеля к домашнему компьютеру.",
    });
  }

  const incoming = new URL(req.url, "http://localhost");
  const rest = incoming.searchParams.get("path") || "";
  const target = upstream + "/api/" + rest;

  const headers = {
    "content-type": req.headers["content-type"] || "application/json",
  };
  if (token) headers["x-nora-token"] = token;

  const init = { method: req.method, headers };
  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body =
      typeof req.body === "string" ? req.body : JSON.stringify(req.body || {});
  }

  let upstreamRes;
  try {
    upstreamRes = await fetch(target, init);
  } catch (error) {
    return sendJson(res, 502, {
      error:
        "Домашний сервер недоступен. Проверь, что сайт и туннель запущены.",
      detail: String(error && error.message ? error.message : error),
    });
  }

  res.statusCode = upstreamRes.status;
  res.setHeader(
    "content-type",
    upstreamRes.headers.get("content-type") || "application/json; charset=utf-8",
  );
  res.setHeader("cache-control", "no-store");

  if (!upstreamRes.body) {
    return res.end();
  }

  const reader = upstreamRes.body.getReader();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      res.write(Buffer.from(chunk.value));
    }
  } catch {
    // клиент закрыл вкладку — молча выходим
  } finally {
    res.end();
  }
}

module.exports = handler;
module.exports.config = { maxDuration: 60 };
