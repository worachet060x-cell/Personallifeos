const { getAiConfig } = require('../../../config/ai');
const HttpError = require('../../../utils/httpError');
const guard = require('../services/resourceGuard');
const chat = require('../services/chatService');
const drafts = require('../services/draftService');
const { OllamaError } = require('../services/ollamaClient');

async function status(req, res) {
  res.json(await guard.getStatus());
}

async function sendChat(req, res) {
  const config = getAiConfig();
  if (!config.enabled) {
    // errorHandler กลางแปลง 5xx เป็น 500 จึงตอบ 503 เองเพื่อให้หน้าเว็บแยก "AI ยังไม่เปิด" ออกจากบั๊กของระบบ
    return res.status(503).json({ error: { message: `ผู้ช่วย AI ยังไม่เปิดใช้: ${config.disabledReason}`, code: 'AI_DISABLED' } });
  }
  const input = chat.parseChat(req.body ?? {});

  const controller = new AbortController();
  res.on('close', () => { if (!res.writableFinished) controller.abort(); }); // ผู้ใช้ปิดหน้า = หยุดสร้างข้อความทันที ปล่อย GPU
  let open = false;
  const send = (event, data) => {
    if (!open) {
      res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.flushHeaders();
      open = true;
    }
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    await chat.run(req.session.userId, input, send, controller.signal);
  } catch (error) {
    if (!open && error instanceof HttpError) throw error; // เช่น 429 คิวเต็ม ก่อนเริ่มสตรีม
    if (controller.signal.aborted) return;
    if (!(error instanceof OllamaError) && !(error instanceof HttpError)) console.error(error);
    send('error', { message: error instanceof OllamaError || error instanceof HttpError ? error.message : 'เกิดข้อผิดพลาดภายในระบบ' });
  }
  if (open) res.end();
}

async function confirmDraft(req, res) {
  res.json(await drafts.confirm(req.session.userId, String(req.params.id)));
}

async function discardDraft(req, res) {
  drafts.discard(req.session.userId, String(req.params.id));
  res.status(204).end();
}

module.exports = { status, sendChat, confirmDraft, discardDraft };
