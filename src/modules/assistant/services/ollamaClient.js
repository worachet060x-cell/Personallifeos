// ตัวเดียวที่คุยกับ Ollama (loopback เท่านั้น) ใช้ fetch ในตัวของ Node ไม่มี dependency เพิ่ม
const { getAiConfig } = require('../../../config/ai');

class OllamaError extends Error {}

async function call(path, { method = 'GET', body, signal, timeoutMs } = {}) {
  const config = getAiConfig();
  if (!config.enabled) throw new OllamaError(config.disabledReason);
  const timeout = AbortSignal.timeout(timeoutMs ?? config.timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const response = await fetch(`${config.url}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: combined,
      redirect: 'error', // ห้ามตาม redirect ออกนอกเครื่อง
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new OllamaError(`Ollama ตอบ ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
    }
    return response;
  } catch (error) {
    if (error instanceof OllamaError) throw error;
    if (timeout.aborted) throw new OllamaError('Ollama ตอบช้าเกินกำหนด');
    if (signal?.aborted) throw error;
    throw new OllamaError('เชื่อมต่อ Ollama ไม่ได้ (เปิดโปรแกรม Ollama หรือยัง?)');
  }
}

async function listModels() {
  const response = await call('/api/tags', { timeoutMs: 5000 });
  return (await response.json()).models ?? [];
}

async function runningModels() {
  const response = await call('/api/ps', { timeoutMs: 5000 });
  return (await response.json()).models ?? [];
}

/** ส่งแชตแบบ stream: เรียก onToken(text) ทุกชิ้น คืน { toolCalls, stats } เมื่อจบ */
async function chatStream({ messages, tools, signal, onToken }) {
  const config = getAiConfig();
  const body = {
    model: config.model,
    messages,
    stream: true,
    think: false, // ปิดโหมดคิดยาว: ประหยัดเวลาและ token บนการ์ดเล็ก
    options: { num_ctx: config.numCtx, num_predict: config.numPredict, temperature: 0.3 },
  };
  if (tools?.length) body.tools = tools;
  const response = await call('/api/chat', { method: 'POST', body, signal });

  const toolCalls = [];
  let stats = null;
  let buffer = '';
  const decoder = new TextDecoder();
  const handle = (line) => {
    if (!line.trim()) return;
    let chunk;
    try { chunk = JSON.parse(line); } catch { throw new OllamaError('ข้อมูลจาก Ollama ไม่ถูกต้อง'); }
    if (chunk.error) throw new OllamaError(String(chunk.error).slice(0, 200));
    if (chunk.message?.content) onToken?.(chunk.message.content);
    if (chunk.message?.tool_calls) toolCalls.push(...chunk.message.tool_calls);
    if (chunk.done) {
      stats = {
        evalCount: chunk.eval_count ?? 0,
        promptEvalCount: chunk.prompt_eval_count ?? 0,
        totalMs: Math.round((chunk.total_duration ?? 0) / 1e6),
      };
    }
  };
  try {
    for await (const part of response.body) {
      buffer += decoder.decode(part, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      lines.forEach(handle);
    }
    handle(buffer);
  } catch (error) {
    if (error instanceof OllamaError || signal?.aborted) throw error;
    throw new OllamaError('การเชื่อมต่อ Ollama ถูกตัดกลางคัน');
  }
  return { toolCalls, stats };
}

module.exports = { listModels, runningModels, chatStream, OllamaError };
