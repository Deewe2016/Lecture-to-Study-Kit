// Each warm function instance has its own bounded FIFO and model cooldowns.
const small = "openai/gpt-oss-20b",
  large = "openai/gpt-oss-120b";
const cooldown = new Map();
const waiting = [];
let active = 0;
class Busy extends Error {
  constructor(ms) {
    super("AI is busy");
    this.seconds = Math.max(1, Math.ceil(ms / 1000));
  }
}
export function sendBusy(error, res) {
  if (!(error instanceof Busy)) return false;
  res.setHeader("Retry-After", String(error.seconds));
  res
    .status(429)
    .json({ error: "AI is busy. Try again in " + error.seconds + " seconds." });
  return true;
}
async function acquire() {
  if (active < 2) {
    active++;
    return;
  }
  if (waiting.length >= 12) throw new Busy(3000);
  await new Promise((resolve, reject) => {
    const next = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(next), 1);
      reject(new Busy(3000));
    }, 8000);
    waiting.push(next);
  });
}
export function retryDelay(header, now = Date.now()) {
  if (!header) return 5000;
  const ms = Number.isFinite(Number(header))
    ? Number(header) * 1000
    : Date.parse(header) - now;
  return Number.isFinite(ms) ? Math.max(1000, ms) : 5000;
}
export function compactHistory(messages) {
  let budget = 16000;
  let start = messages.length;
  while (start) {
    const size = messages[start - 1].content.length;
    if (size > budget && start < messages.length) break;
    budget -= size;
    start--;
  }
  while (start < messages.length - 1 && messages[start].role === "assistant")
    start++;
  return messages.slice(start);
}
export async function groqFetch(url, init) {
  const audio = init.body instanceof FormData;
  const payload = audio ? null : JSON.parse(init.body);
  const primary = audio ? init.body.get("model") : payload.model;
  const models = [primary];
  // Preserve vision inputs, strict schemas and custom model settings.
  if (
    !audio &&
    [small, large].includes(primary) &&
    !payload.messages.some((m) => Array.isArray(m.content))
  ) {
    models.push(primary === small ? large : small);
  }
  let until = Infinity;
  for (const model of models) {
    await acquire();
    try {
      const resume = cooldown.get(model) || 0;
      if (resume > Date.now()) {
        until = Math.min(until, resume);
        continue;
      }
      const response = await fetch(
        url,
        audio ? init : { ...init, body: JSON.stringify({ ...payload, model }) },
      );
      if (response.status !== 429) {
        if (model !== primary && [400, 403, 404].includes(response.status)) {
          await response.body?.cancel();
          break;
        }
        return response;
      }
      const reset =
        Date.now() + retryDelay(response.headers.get("retry-after"));
      cooldown.set(model, Math.max(reset, cooldown.get(model) || 0));
      until = Math.min(until, reset);
      await response.body?.cancel();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  }
  throw new Busy(until - Date.now());
}
