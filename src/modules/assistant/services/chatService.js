const { getAiConfig } = require('../../../config/ai');
const HttpError = require('../../../utils/httpError');
const queue = require('./queue');
const ollama = require('./ollamaClient');
const prompts = require('./promptBuilder');
const context = require('./contextService');
const drafts = require('./draftService');

function parseChat(body) {
  const config = getAiConfig();
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!message) throw new HttpError(400, 'พิมพ์ข้อความก่อนส่ง', { message: 'พิมพ์ข้อความก่อนส่ง' });
  if (message.length > config.maxMessageChars) {
    throw new HttpError(400, `ข้อความยาวเกิน ${config.maxMessageChars} ตัวอักษร`, { message: `ไม่เกิน ${config.maxMessageChars} ตัวอักษร` });
  }
  return { message, history: body.history };
}

/** รันหนึ่งรอบแชต ส่งเหตุการณ์ผ่าน send(event, data) ผู้เรียกเปิด SSE และจัดการ abort */
async function run(userId, { message, history }, send, signal) {
  const config = getAiConfig();
  const release = await queue.acquire(config.queueMax);
  try {
    if (signal.aborted) return;
    send('status', { text: 'กำลังคิด…' });
    const summary = await context.buildSummary(userId);
    const messages = prompts.build({ summary, history, message });
    let emitted = false;
    const emit = (text) => { emitted = emitted || text.trim() !== ''; send('token', { text }); };
    const ask = (tools) => ollama.chatStream({ messages, tools, signal, onToken: emit });
    let reply;
    try {
      reply = await ask(drafts.TOOLS);
    } catch (error) {
      // โมเดลบางรุ่น (เช่น gemma3) ไม่รองรับ tools: ตอบแชตอย่างเดียว ไม่สร้างร่าง
      if (!/does not support tools/i.test(error.message)) throw error;
      reply = await ask(undefined);
    }
    const { toolCalls, stats } = reply;

    for (const call of toolCalls.slice(0, 3)) {
      const result = await drafts.fromToolCall(userId, call);
      if (result.draft) {
        send('draft', result.draft);
        send('token', { text: `${emitted ? '\n' : ''}เตรียมร่างให้แล้ว: ${result.draft.label}\nกด "ยืนยัน" ถ้าถูกต้อง` });
        emitted = true;
      } else {
        send('token', { text: `${emitted ? '\n' : ''}${result.error}` });
        emitted = true;
      }
    }
    send('done', { stats });
  } finally {
    release();
  }
}

module.exports = { parseChat, run };
