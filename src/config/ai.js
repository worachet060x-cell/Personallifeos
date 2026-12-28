// ตั้งค่า Local AI (Ollama เท่านั้น ไม่มี Cloud) อ่านจาก process.env ทุกครั้งที่เรียก เพื่อให้เทสต์ปรับค่าได้
// ถ้า OLLAMA_URL ไม่ใช่ loopback จะ "ปิด AI" ทันที (fail closed) ข้อมูลผู้ใช้จึงไม่มีทางออกนอกเครื่อง

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function integer(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} ใน .env ต้องเป็นจำนวนเต็ม ${min}-${max}`);
  }
  return value;
}

/** คืน URL ที่ปลอดภัย (http, loopback เท่านั้น) หรือ null */
function safeOllamaUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:') return null;
    if (!LOOPBACK_HOSTS.has(url.hostname)) return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function getAiConfig() {
  const requested = process.env.AI_ENABLED === 'true';
  const url = safeOllamaUrl(process.env.OLLAMA_URL || 'http://127.0.0.1:11434');
  const model = (process.env.AI_MODEL || '').trim();
  let disabledReason = null;
  if (!requested) disabledReason = 'ปิดอยู่ (AI_ENABLED ไม่ใช่ true)';
  else if (!url) disabledReason = 'OLLAMA_URL ต้องเป็น http และ loopback เท่านั้น (127.0.0.1 / localhost / ::1)';
  else if (!model) disabledReason = 'ยังไม่ได้ตั้ง AI_MODEL ใน .env';
  return {
    enabled: disabledReason === null,
    disabledReason,
    url,
    model,
    // งบสำหรับ RTX 3050 6GB: บริบทเริ่ม 4096 และตอบไม่เกิน 512 token ดู docs/MASTER_PROMPT.md ข้อ 2.2
    numCtx: integer('AI_NUM_CTX', 4096, 1024, 16384),
    numPredict: integer('AI_NUM_PREDICT', 512, 64, 2048),
    timeoutMs: integer('AI_TIMEOUT_MS', 90000, 5000, 600000),
    queueMax: integer('AI_QUEUE_MAX', 3, 0, 10),
    maxMessageChars: 1000,
    historyTurns: 6,
  };
}

module.exports = { getAiConfig, safeOllamaUrl };
