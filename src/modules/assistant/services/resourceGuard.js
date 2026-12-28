// ตรวจว่าโมเดลที่ใช้อยู่ "พอดีการ์ด": ต้องอยู่บน GPU 100% ถ้าล้นไป RAM จะช้ามาก
const { getAiConfig } = require('../../../config/ai');
const ollama = require('./ollamaClient');

const GB = 1024 ** 3;
const VRAM_BUDGET_GB = 5.0; // เหลือ ~1 GB ให้ Windows/เบราว์เซอร์ ดู docs/MASTER_PROMPT.md ข้อ 2.2

const sameModel = (a, b) => a === b || a.replace(/:latest$/, '') === b.replace(/:latest$/, '');

async function getStatus() {
  const config = getAiConfig();
  const status = {
    enabled: config.enabled,
    reason: config.disabledReason,
    model: config.model || null,
    reachable: false,
    modelInstalled: false,
    loaded: null,
    warnings: [],
  };
  if (!config.enabled) return status;
  try {
    const installed = await ollama.listModels();
    status.reachable = true;
    status.modelInstalled = installed.some((m) => sameModel(m.name, config.model));
    if (!status.modelInstalled) status.warnings.push(`ยังไม่ได้ดึงโมเดล: รัน ollama pull ${config.model}`);

    const active = (await ollama.runningModels()).find((m) => sameModel(m.name, config.model));
    if (active) {
      const total = Number(active.size) || 0;
      const vram = Number(active.size_vram) || 0;
      const gpuPercent = total ? Math.round((vram / total) * 100) : 0;
      status.loaded = { sizeGb: +(total / GB).toFixed(2), vramGb: +(vram / GB).toFixed(2), gpuPercent };
      if (gpuPercent < 100) status.warnings.push(`โมเดลอยู่บน GPU เพียง ${gpuPercent}% จะช้า ลด AI_NUM_CTX หรือใช้โมเดลเล็กลง`);
      if (vram / GB > VRAM_BUDGET_GB) status.warnings.push(`ใช้ VRAM ${(vram / GB).toFixed(1)} GB เกินงบ ${VRAM_BUDGET_GB} GB`);
    }
  } catch (error) {
    status.warnings.push(error.message);
  }
  return status;
}

module.exports = { getStatus, VRAM_BUDGET_GB };
