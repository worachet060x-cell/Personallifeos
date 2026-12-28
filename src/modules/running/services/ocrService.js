// OCR ในเครื่อง (Tesseract.js) ไม่ส่งภาพออกอินเทอร์เน็ต ไฟล์ภาษามาจากแพ็กเกจ @tesseract.js-data
const fs = require('node:fs/promises');
const path = require('node:path');
const { createWorker } = require('tesseract.js');
const { storageDir } = require('./imageService');

const TIMEOUT_MS = 120_000;
// ค่าเริ่มต้น eng+tha (Huawei Health ภาษาไทย) ตั้ง RUNNING_OCR_LANGS=eng ถ้าใช้ UI อังกฤษอย่างเดียว
const languages = () => (process.env.RUNNING_OCR_LANGS || 'eng+tha').split('+').filter((l) => /^(eng|tha)$/.test(l));

let worker = null;
let workerLangs = '';
let queue = Promise.resolve();
let override = null; // ใช้ในเทสต์

/** รวมไฟล์ภาษาจากแพ็กเกจเข้าโฟลเดอร์เดียว (tesseract.js ใช้ langPath เดียว) */
async function languageDir(langs) {
  const dir = path.join(storageDir(), '_lang');
  await fs.mkdir(dir, { recursive: true });
  for (const lang of langs) {
    const target = path.join(dir, `${lang}.traineddata.gz`);
    try {
      await fs.access(target);
    } catch {
      const pkg = path.dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
      await fs.copyFile(path.join(pkg, '4.0.0_best_int', `${lang}.traineddata.gz`), target);
    }
  }
  return dir;
}

async function getWorker() {
  const langs = languages();
  const key = langs.join('+') || 'eng';
  if (worker && workerLangs === key) return worker;
  if (worker) await worker.terminate();
  const langPath = await languageDir(langs.length ? langs : ['eng']);
  worker = await createWorker(key, 1, { langPath, gzip: true, cacheMethod: 'none' });
  workerLangs = key;
  return worker;
}

function withTimeout(promise) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('OCR timeout')), TIMEOUT_MS); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** รวมคำที่ Tesseract แยกกันในโหมด sparse กลับเป็นบรรทัด (คำที่อยู่แนวเดียวกัน เรียงซ้าย→ขวา) */
function regroup(words) {
  const items = words
    .filter((w) => w.text?.trim() && w.bbox)
    .map((w) => ({ text: w.text.trim(), confidence: w.confidence, x0: w.bbox.x0, yc: (w.bbox.y0 + w.bbox.y1) / 2, h: Math.max(1, w.bbox.y1 - w.bbox.y0) }))
    .sort((a, b) => a.yc - b.yc);
  const rows = [];
  for (const item of items) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(item.yc - row.yc) <= 0.6 * Math.min(item.h, row.h)) {
      row.words.push(item);
      row.yc = row.words.reduce((sum, w) => sum + w.yc, 0) / row.words.length;
      row.h = Math.min(row.h, item.h);
    } else {
      rows.push({ words: [item], yc: item.yc, h: item.h });
    }
  }
  return rows.map((row) => {
    row.words.sort((a, b) => a.x0 - b.x0);
    return {
      text: row.words.map((w) => w.text).join(' '),
      confidence: row.words.reduce((sum, w) => sum + w.confidence, 0) / row.words.length,
    };
  });
}

// โหมดอ่านสองแบบต่อภาพ: 11 = sparse (เจอตัวเลขใหญ่ที่แยกจากข้อความ ซึ่งโหมด 3 มักข้าม) และ 3 = อัตโนมัติ (อ่านป้ายกำกับและแถวตารางดีกว่า)
const PASSES = ['11', '3'];

async function pass(tesseract, image, mode) {
  await tesseract.setParameters({ tessedit_pageseg_mode: mode });
  const { data } = await tesseract.recognize(image, {}, { blocks: true });
  const words = [];
  const lines = [];
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        lines.push({ text: line.text, confidence: line.confidence });
        words.push(...(line.words ?? []));
      }
    }
  }
  const rows = mode === '11' && words.length ? regroup(words) : lines;
  if (!rows.length && data.text) rows.push(...data.text.split('\n').map((text) => ({ text, confidence: data.confidence })));
  return { rows, confidence: data.confidence ?? null };
}

async function runTesseract(image) {
  const tesseract = await getWorker();
  const results = [];
  for (const mode of PASSES) results.push(await pass(tesseract, image, mode));
  const [primary, ...others] = results;
  return {
    text: primary.rows.map((r) => r.text).join('\n'),
    confidence: primary.confidence,
    lines: primary.rows,
    passes: others.map((r) => r.rows),
  };
}

/** ทีละภาพ (เครื่องส่วนตัว RAM จำกัด) ถ้าภาพหนึ่งค้างหรือพัง worker จะถูกสร้างใหม่ครั้งถัดไป */
function recognize(image) {
  const task = queue.then(async () => {
    if (override) return override(image);
    try {
      return await withTimeout(runTesseract(image));
    } catch (error) {
      if (worker) { const old = worker; worker = null; old.terminate().catch(() => {}); }
      throw error;
    }
  });
  queue = task.catch(() => {});
  return task;
}

async function shutdown() {
  await queue;
  if (worker) { await worker.terminate(); worker = null; }
}

/** เทสต์ใช้แทน OCR จริงด้วยฟังก์ชัน (image) => { text, confidence, lines } ส่ง null เพื่อกลับไปใช้ของจริง */
function setRecognizer(fn) { override = fn; }

module.exports = { recognize, shutdown, setRecognizer };
