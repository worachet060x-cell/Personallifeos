// "ร่าง" ที่รอผู้ใช้กดยืนยัน: โมเดลเขียนข้อมูลเองไม่ได้ ทุกการบันทึกต้องผ่านขั้นนี้
// เก็บในหน่วยความจำ (หมดอายุ 15 นาที, หายเมื่อรีสตาร์ท server) ไม่เก็บเนื้อหาแชตลงดิสก์
const crypto = require('node:crypto');
const HttpError = require('../../../utils/httpError');
const { bangkokDate } = require('../../../utils/date');
const waterService = require('../../fitness/services/waterService');
const { parseWaterLog } = require('../../fitness/utils/healthValidators');
const financeService = require('../../finance/services/financeService');
const { parseTransaction } = require('../../finance/utils/financeValidators');

const TTL_MS = 15 * 60 * 1000;
const MAX_PER_USER = 10;
const drafts = new Map();

const baht = (n) => Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });

function sweep() {
  const now = Date.now();
  for (const [id, draft] of drafts) if (draft.expires <= now) drafts.delete(id);
}

function store(userId, type, payload, label) {
  sweep();
  const mine = [...drafts.entries()].filter(([, d]) => d.userId === userId);
  if (mine.length >= MAX_PER_USER) drafts.delete(mine[0][0]); // ทิ้งร่างที่เก่าที่สุด
  const id = crypto.randomBytes(12).toString('hex');
  drafts.set(id, { userId, type, payload, label, expires: Date.now() + TTL_MS });
  return { id, type, label, payload };
}

const asText = (value) => (typeof value === 'string' ? value : String(value ?? ''));

/** แปลง tool call จากโมเดล -> ร่างที่ตรวจแล้ว (ผ่าน validator เดิม) หรือข้อความอธิบายว่าทำไมสร้างไม่ได้ */
async function fromToolCall(userId, call) {
  const name = call?.function?.name;
  let args = call?.function?.arguments ?? {};
  if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
  const today = bangkokDate();

  try {
    if (name === 'propose_water') {
      const payload = parseWaterLog({ amount_ml: Number(args.amount_ml), log_date: today });
      return { draft: store(userId, 'water', payload, `บันทึกน้ำดื่ม ${payload.amount_ml} มล. (วันนี้)`) };
    }
    if (name === 'propose_transaction') {
      const kind = args.kind === 'income' ? 'income' : 'expense';
      const wanted = asText(args.category).trim().toLowerCase();
      const categories = (await financeService.listCategories(userId)).filter((c) => c.kind === kind);
      const category = categories.find((c) => c.name.toLowerCase() === wanted)
        ?? categories.find((c) => wanted && (c.name.toLowerCase().includes(wanted) || wanted.includes(c.name.toLowerCase())));
      if (!category) {
        return { error: `ไม่พบหมวดหมู่ "${asText(args.category)}" ลองเลือกจากหมวดที่มี: ${categories.map((c) => c.name).join(', ')}` };
      }
      const payload = parseTransaction({
        kind,
        amount: Number(args.amount),
        category_id: category.id,
        tx_date: /^\d{4}-\d{2}-\d{2}$/.test(asText(args.date)) ? args.date : today,
        note: asText(args.note).slice(0, 200),
      });
      const label = `${kind === 'income' ? 'รายรับ' : 'รายจ่าย'} ${baht(payload.amount)} บาท หมวด ${category.name}${payload.note ? ` (${payload.note})` : ''} วันที่ ${payload.tx_date}`;
      return { draft: store(userId, 'transaction', payload, label) };
    }
  } catch (error) {
    if (error.status === 400 || error.fields) {
      return { error: `ข้อมูลที่โมเดลเตรียมไว้ไม่ถูกต้อง: ${Object.values(error.fields ?? {}).join(' / ') || error.message}` };
    }
    throw error;
  }
  return { error: 'ไม่รู้จักเครื่องมือที่โมเดลเรียก' };
}

function take(userId, id) {
  sweep();
  const draft = drafts.get(id);
  // ร่างของคนอื่นตอบ 404 เหมือนไม่มีอยู่ (กติกาเดียวกับ resource อื่น)
  if (!draft || draft.userId !== userId) throw new HttpError(404, 'ไม่พบร่างนี้ (อาจหมดอายุแล้ว)');
  return draft;
}

async function confirm(userId, id) {
  const draft = take(userId, id);
  drafts.delete(id); // ใช้ได้ครั้งเดียว กดซ้ำ/ส่งซ้ำไม่บันทึกสองรอบ
  try {
    if (draft.type === 'water') {
      return { type: 'water', saved: await waterService.createLog(userId, parseWaterLog({ amount_ml: draft.payload.amount_ml, log_date: draft.payload.log_date })) };
    }
    return { type: 'transaction', saved: await financeService.createTransaction(userId, parseTransaction(draft.payload)) };
  } catch (error) {
    if (!(error.status >= 400 && error.status < 500)) drafts.set(id, draft); // ล้มเพราะระบบ: คืนร่างให้ลองใหม่
    throw error;
  }
}

function discard(userId, id) {
  take(userId, id);
  drafts.delete(id);
}

function clearAll() { drafts.clear(); }

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'propose_water',
      description: 'สร้างร่างบันทึกน้ำดื่มของวันนี้ (ผู้ใช้ต้องกดยืนยันเอง)',
      parameters: { type: 'object', properties: { amount_ml: { type: 'integer', description: 'ปริมาณน้ำเป็นมิลลิลิตร' } }, required: ['amount_ml'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_transaction',
      description: 'สร้างร่างรายรับหรือรายจ่าย (ผู้ใช้ต้องกดยืนยันเอง)',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['income', 'expense'], description: 'income = รายรับ, expense = รายจ่าย' },
          amount: { type: 'number', description: 'จำนวนเงินบาท' },
          category: { type: 'string', description: 'ชื่อหมวดหมู่ เช่น อาหาร เดินทาง' },
          note: { type: 'string', description: 'บันทึกสั้นๆ (ไม่บังคับ)' },
        },
        required: ['kind', 'amount', 'category'],
      },
    },
  },
];

module.exports = { fromToolCall, confirm, discard, clearAll, TOOLS };
