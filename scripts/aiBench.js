// วัดโมเดลบนเครื่องจริง: node scripts/aiBench.js [ชื่อโมเดล]  (ต้องเปิด Ollama ไว้ และ ollama pull โมเดลแล้ว)
// ตรวจเกณฑ์ใน docs/MASTER_PROMPT.md ข้อ 3: 100% GPU, VRAM <= 5.5 GB, >= 15 token/s, token แรก <= 5 วินาที
require('../src/config/env');
const { getAiConfig, safeOllamaUrl } = require('../src/config/ai');

const GB = 1024 ** 3;
const config = getAiConfig();
const base = safeOllamaUrl(process.env.OLLAMA_URL || 'http://127.0.0.1:11434');
const model = process.argv[2] || config.model;
const numCtx = config.numCtx;

const PROMPTS = [
  'วันนี้กินข้าวมันไก่ 1 จาน ไข่ต้ม 1 ฟอง ควรกินอะไรเพิ่มให้ได้โปรตีนพอ ตอบสั้นๆ',
  'สรุปการใช้จ่าย: อาหาร 3,200 เดินทาง 900 ช้อปปิ้ง 1,500 บาท ควรลดหมวดไหน ตอบ 3 ข้อ',
];

async function chat(prompt) {
  const started = performance.now();
  let first = null;
  const response = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, stream: true, think: false,
      messages: [{ role: 'user', content: prompt }],
      options: { num_ctx: numCtx, num_predict: 256, temperature: 0.3 },
    }),
  });
  if (!response.ok) throw new Error(`Ollama ตอบ ${response.status}: ${await response.text()}`);
  let buffer = '';
  let stats = null;
  let text = '';
  for await (const part of response.body) {
    buffer += Buffer.from(part).toString('utf8');
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines.filter(Boolean)) {
      const chunk = JSON.parse(line);
      if (chunk.message?.content) { first ??= performance.now() - started; text += chunk.message.content; }
      if (chunk.done) stats = chunk;
    }
  }
  return { first, text, tokensPerSecond: stats.eval_count / (stats.eval_duration / 1e9), tokens: stats.eval_count };
}

(async () => {
  if (!base) throw new Error('OLLAMA_URL ต้องเป็น loopback');
  if (!model) throw new Error('ระบุชื่อโมเดล เช่น node scripts/aiBench.js qwen3.5:4b');
  console.log(`โมเดล: ${model}  num_ctx: ${numCtx}\n`);
  const results = [];
  for (const [index, prompt] of PROMPTS.entries()) {
    const r = await chat(prompt);
    results.push(r);
    console.log(`รอบ ${index + 1}${index === 0 ? ' (โหลดเย็น)' : ''}: token แรก ${(r.first / 1000).toFixed(1)} วิ, ${r.tokensPerSecond.toFixed(1)} token/วินาที (${r.tokens} token)`);
    console.log(`  ${r.text.replace(/\s+/g, ' ').slice(0, 120)}…`);
  }
  const ps = (await (await fetch(`${base}/api/ps`)).json()).models.find((m) => m.name === model || m.name === `${model}:latest`);
  const warm = results.at(-1);
  const gpu = ps ? Math.round((ps.size_vram / ps.size) * 100) : null;
  const vram = ps ? ps.size_vram / GB : null;
  const verdict = (ok) => (ok ? 'ผ่าน' : 'ไม่ผ่าน');
  console.log('\n--- ผลเทียบเกณฑ์ ---');
  console.log(`GPU 100%        : ${gpu === null ? 'ไม่พบข้อมูล' : `${gpu}% -> ${verdict(gpu === 100)}`}`);
  console.log(`VRAM <= 5.5 GB  : ${vram === null ? 'ไม่พบข้อมูล' : `${vram.toFixed(2)} GB -> ${verdict(vram <= 5.5)}`}  (ดูค่ารวมของทั้งเครื่องด้วย nvidia-smi)`);
  console.log(`>= 15 token/s   : ${warm.tokensPerSecond.toFixed(1)} -> ${verdict(warm.tokensPerSecond >= 15)}`);
  console.log(`token แรก <= 5 วิ (อุ่นแล้ว): ${(warm.first / 1000).toFixed(1)} วิ -> ${verdict(warm.first <= 5000)}`);
})().catch((error) => { console.error(`ล้มเหลว: ${error.message}`); process.exit(1); });
