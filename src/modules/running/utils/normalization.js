// แปลงข้อความ OCR (หน้าจอ Huawei Health) เป็นค่ากลางของระบบ
// หลักการ: อ่านไม่ออก/ไม่แน่ใจ = null ห้ามเดา และห้ามแก้ค่าให้ตรงกันเอง ทำได้แค่ "เตือน"
// หน่วยกลาง: ระยะ/ความชัน = เมตร, เวลา = วินาที, pace = วินาที/กม., HR = bpm, cadence = ก้าว/นาที
const { paceSecondsPerKm } = require('./pace');

const LOW_CONFIDENCE = 70; // ต่ำกว่านี้ให้ผู้ใช้ตรวจเป็นพิเศษ

const DECIMAL = String.raw`(\d{1,3}(?:[.,]\d{1,2})?)`;
const CLOCK_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/;

const num = (text) => Number(String(text).replace(',', '.'));
const clockSeconds = ([h, m, s]) => (s === undefined ? Number(h) * 60 + Number(m) : Number(h) * 3600 + Number(m) * 60 + Number(s));

// ---------- ตัวอ่านค่า (anchored ต้นสตริง) : คืน { value, length } หรือ null ----------
const re = (pattern, read) => (text) => {
  const m = pattern.exec(text);
  if (!m) return null;
  const value = read(m);
  // ตัวเลขที่ถูกตัดกลางคัน (เช่น "5" จาก "5.02" หรือ "6" จาก "6'11") ไม่ใช่ค่าของช่องนี้
  if (!Number.isFinite(value) || /^([\d.,:'′’]|[/-]\d)/.test(text.slice(m[0].length))) return null;
  return { value, length: m[0].length };
};
const QUOTE = String.raw`(?:\s*(?:["″”]|''|’’|'))?`;
const takePace = (text) => {
  // 6'13" | 6:13 | 6'1 3" (วรรคแทรกในวินาที) | 7 29' (ฟันหนูเลื่อน) | 613" (ตกเครื่องหมายนาที)
  const forms = [
    re(new RegExp(String.raw`^(\d{1,2})\s*['′’:]\s*(\d{2})${QUOTE}`), (m) => Number(m[1]) * 60 + Number(m[2])),
    re(new RegExp(String.raw`^(\d{1,2})\s*['′’]\s*(\d) (\d)${QUOTE}`), (m) => Number(m[1]) * 60 + Number(m[2] + m[3])),
    re(/^(\d{1,2}) (\d{2})['′’]/, (m) => Number(m[1]) * 60 + Number(m[2])),
    re(/^(\d)(\d{2})\s*["″”]/, (m) => Number(m[1]) * 60 + Number(m[2])),
  ];
  for (const form of forms) { const hit = form(text); if (hit) return hit; }
  return null;
};
const takeClock = re(CLOCK_RE, (m) => clockSeconds([m[1], m[2], m[3]]));
const takeInt = re(/^(\d{1,4})/, (m) => Number(m[1]));
const takeDecimal = (digits) => re(new RegExp(String.raw`^(\d{1,${digits}}(?:[.,]\d{1,2})?)`), (m) => num(m[1]));
const takeKm = re(new RegExp(`^${DECIMAL}\\s*(?:km|kilomet\\w*|กม)?`, 'i'), (m) => Math.round(num(m[1]) * 1000));
// Training effect: "3.4" หรือ "3 4" (OCR ทำจุดหาย)
const takeTe = re(/^(\d)(?:\s*[.,]?\s*(\d))?(?!\d)/, (m) => num(m[2] === undefined ? m[1] : `${m[1]}.${m[2]}`));
const takeStride = re(new RegExp(`^${DECIMAL}\\s*(m|cm)?(?![a-z])`, 'i'),
  (m) => (m[2]?.toLowerCase() === 'm' || (num(m[1]) < 3 && !m[2]) ? Math.round(num(m[1]) * 100) : Math.round(num(m[1]))));
const takeMeters = re(/^(\d{1,4}(?:[.,]\d)?)/, (m) => Math.round(num(m[1])));
const takeVo2Unit = re(/^(\d{2}(?:[.,]\d)?)\s*(?:มล|ml)/i, (m) => num(m[1]));
const takeMetersUnit = re(/^(\d{1,4}(?:[.,]\d)?)\s*(?:ม|m)(?![\p{L}])/iu, (m) => Math.round(num(m[1])));
const takeAny = re(/^(\d[\d.,:'″"]*)/, () => 0); // ใช้ข้ามค่าของช่องที่ไม่เก็บ ให้ตำแหน่งยังตรงกัน

// ---------- ช่อง (label ภาษาอังกฤษและไทย Huawei Health) ----------
// ahead: ค่าอาจอยู่ถัดลงไปได้กี่บรรทัด (ตัวเลขเหนือชื่อก็ลองด้วย)
const FIELDS = [
  { key: 'distance_m', label: /(?<!lap\s)(?<!split\s)(distance|ระยะทาง)/i, take: takeKm },
  { key: 'duration_s', label: /(?<!start\s)(?<!lap\s)(workout\s*duration|duration|moving\s*time|total\s*time|ระยะเวลา(?!รวม))/i, take: takeClock },
  { key: 'avg_pace_s_km', label: /(avg\.?|average)\s*pace|pace\s*\(?\s*avg|pace\s*เฉลี่ย|เพซเฉลี่ย|ความเร็วเฉลี่ย(?=.*\/\s*กม)/i, take: takePace },
  { key: 'best_pace_s_km', label: /(best|fastest|max\.?)\s*pace/i, take: takePace },
  { key: 'avg_hr', label: /(avg\.?|average)\s*(heart\s*rate|hr)|หัวใจเฉลี่ย/i, take: takeInt },
  { key: 'max_hr', label: /(max\.?|maximum)\s*(heart\s*rate|hr)|หัวใจสูงสุด/i, take: takeInt },
  { key: 'avg_cadence', label: /(avg\.?|average)\s*cadence|รอบขาเฉลี่ย/i, take: takeInt },
  { key: 'max_cadence', label: /(max\.?|maximum)\s*cadence|รอบขาสูงสุด/i, take: takeInt },
  { key: 'stride_length_cm', label: /(avg\.?|average)?\s*stride(\s*length)?|ช่วงก้าวเฉลี่ย|ความยาวก้าว/i, take: takeStride },
  { key: 'elevation_gain_m', label: /elevation\s*gain|total\s*ascent|cumulative\s*(climb|ascent)|ทางขึ้นทั้งหมด|ความสูงสะสม/i, take: takeMeters, crossTake: takeMetersUnit, minConfidence: 88 },
  { key: 'calories_kcal', label: /calories(?!\s*(active|burned))|แคลอรี่ทั้งหมด|total\s*calories/i, take: takeInt },
  { key: 'vo2max', label: /vo2\s*max/i, take: takeDecimal(2), crossTake: takeVo2Unit, ahead: 3 },
  { key: 'training_effect', label: /(?<!aerobic\s)(?<!anaerobic\s)training\s*effect/i, take: takeTe },
  { key: 'aerobic_te', label: /(?<!an)aerobic\s*(training\s*)?(effect|te)|(?<!แอน)ผลการฝึกแบบแอโรบิ[กค]/i, take: takeTe, ahead: 2 },
  { key: 'anaerobic_te', label: /anaerobic\s*(training\s*)?(effect|te)|ผลการฝึกแบบแอนแอโรบิ[กค]/i, take: takeTe, ahead: 2 },
];
// ช่องที่ไม่เก็บแต่อยู่แถวเดียวกัน: ต้องรู้ตำแหน่งเพื่อจับคู่ "แถวชื่อช่อง" กับ "แถวตัวเลข" ให้ตรงลำดับ
const SKIPPED = [
  /แคลอรี่ขณะเคลื่อนไหว|active\s*calories/i, /ความเร็วเฉลี่ย(?!.*\/\s*กม)|avg\.?\s*speed/i, /ปริมาณการฝึก|training\s*load/i,
  /ทางลงทั้งหมด|total\s*descent/i, /ก้าว\s*$/,
];
// หัวข้อกราฟ: ใต้หัวข้อมีแถว "เฉลี่ย / สูงสุด" ที่ความหมายขึ้นกับหัวข้อ
const SECTIONS = [
  { name: 'hr', title: /อัตราการเต้นของหัวใจ\s*\(\s*bpm/i, avg: 'avg_hr', max: 'max_hr' },
  { name: 'cadence', title: /^รอบขา\s*\(/, avg: 'avg_cadence', max: 'max_cadence' },
  { name: 'pace', title: /^เพซ\s*\(/, avg: 'avg_pace_s_km', max: 'best_pace_s_km' },
  { name: 'other', title: /^(ระดับความสูง|เวลาที่สัมผัสพื้น|การกระเด้งตัวขณะวิ่ง|ความสมดุล|ประสิทธิภาพ|รูปแบบการวิ่ง)/ },
];
const TAKERS = { avg_hr: takeInt, max_hr: takeInt, avg_cadence: takeInt, max_cadence: takeInt, avg_pace_s_km: takePace, best_pace_s_km: takePace };

// ช่วงที่เป็นไปได้ของแต่ละช่อง นอกช่วง = เตือน (ไม่แก้ค่า)
const LIMITS = {
  distance_m: [100, 100000, 'ระยะ 0.1–100 กม.'],
  duration_s: [30, 86400, 'เวลา 30 วินาที–24 ชม.'],
  avg_pace_s_km: [120, 1200, 'pace 2:00–20:00 /กม.'],
  best_pace_s_km: [100, 1200, 'pace 1:40–20:00 /กม.'],
  avg_hr: [30, 250, 'HR 30–250 bpm'],
  max_hr: [30, 250, 'HR 30–250 bpm'],
  avg_cadence: [60, 260, 'cadence 60–260 spm'],
  max_cadence: [60, 300, 'cadence 60–300 spm'],
  stride_length_cm: [30, 250, 'ความยาวก้าว 30–250 ซม.'],
  elevation_gain_m: [0, 5000, 'ความชัน 0–5000 ม.'],
  calories_kcal: [1, 20000, 'แคลอรี่ 1–20000 kcal'],
  vo2max: [10, 90, 'VO2max 10–90'],
  training_effect: [0, 5, 'Training Effect 0–5'],
  aerobic_te: [0, 5, 'Aerobic TE 0–5'],
  anaerobic_te: [0, 5, 'Anaerobic TE 0–5'],
};

const CORE_FIELDS = ['activity_date', 'distance_m', 'duration_s'];
const ALL_FIELDS = ['activity_date', 'start_time', ...FIELDS.map((f) => f.key)];

// ---------- วันที่และเวลาเริ่ม ----------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const two = (n) => String(n).padStart(2, '0');

function validDate(year, month, day) {
  const y = year > 2400 ? year - 543 : year; // พ.ศ. → ค.ศ.
  const date = new Date(Date.UTC(y, month - 1, day));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${y}-${two(month)}-${two(day)}`;
}

/** คืน { date, ambiguous, index, length } หรือ null */
function findDate(line) {
  let m = /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(line);
  if (m) {
    const date = validDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (date) return { date, ambiguous: false, index: m.index, length: m[0].length };
  }
  m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/.exec(line);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const date = validDate(Number(m[3]), b, a); // วัน/เดือน/ปี
    if (date) return { date, ambiguous: a <= 12 && b <= 12 && a !== b, index: m.index, length: m[0].length };
  }
  m = /\b(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/.exec(line);
  if (m && MONTHS.includes(m[2].slice(0, 3).toLowerCase())) {
    const date = validDate(Number(m[3]), MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, Number(m[1]));
    if (date) return { date, ambiguous: false, index: m.index, length: m[0].length };
  }
  m = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/.exec(line);
  if (m && MONTHS.includes(m[1].slice(0, 3).toLowerCase())) {
    const date = validDate(Number(m[3]), MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, Number(m[2]));
    if (date) return { date, ambiguous: false, index: m.index, length: m[0].length };
  }
  return null;
}

function findStartTime(line, after = 0) {
  const m = /(?<![\d:])(\d{1,2}):(\d{2})(?!:\d)\s*(am|pm)?/i.exec(line.slice(after));
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  if (m[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0);
  }
  if (hour > 23 || minute > 59) return null;
  return `${two(hour)}:${two(minute)}:00`;
}

// ---------- เตรียมบรรทัด ----------
// Tesseract (ภาษาไทย) ใส่วรรคคั่นทุกตัวอักษร "ร ะ ย ะ เว ล า" และบางทีแยกตัวเลขจากหน่วย "1 53 bpm"
const THAI_GAP = /([\u0E00-\u0E7F])\s+(?=[\u0E00-\u0E7F])/g;
function despace(text) {
  let current = text;
  let previous;
  do { previous = current; current = current.replace(THAI_GAP, '$1'); } while (current !== previous);
  return current;
}
function prepareLine(raw) {
  const text = despace(String(raw ?? '').replace(/\s+/g, ' ').trim());
  return text.replace(/(?<![\d:.'"/,])(\d{1,2}) (\d{1,3})(?= ?(?:bpm|kcal|spm|ก้าว)(?!\p{L}))/giu, '$1$2');
}

// ---------- ค้นหาค่าใกล้ชื่อช่อง ----------
const globalOf = (rx) => new RegExp(rx.source, rx.flags.includes('g') ? rx.flags : `${rx.flags}g`);

/** ชื่อช่องทุกอันในบรรทัดเรียงตามตำแหน่ง (รวมช่องที่ไม่เก็บ เพื่อจับคู่แถวชื่อกับแถวตัวเลขให้ตรงลำดับ) */
function labelHits(text, section) {
  const hits = [];
  for (const field of FIELDS) {
    for (const m of text.matchAll(globalOf(field.label))) {
      hits.push({ key: field.key, take: field.take, crossTake: field.crossTake ?? field.take, minConfidence: field.minConfidence, ahead: field.ahead ?? 1, start: m.index, end: m.index + m[0].length });
    }
  }
  for (const skip of SKIPPED) {
    const m = skip.exec(text);
    if (m) hits.push({ key: null, take: takeAny, crossTake: takeAny, ahead: 1, start: m.index, end: m.index + m[0].length });
  }
  if (section?.avg && !/\d/.test(text)) {
    const avg = /เฉล\S{0,2}ย|\bavg\b|average/i.exec(text);
    const max = (section.name === 'pace' ? /เร็วที่สุด|สูงสุด/ : /สูงสุด|\bmax/i).exec(text);
    for (const [found, key] of [[avg, section.avg], [max, section.max]]) {
      if (found && !hits.some((h) => h.key === key)) hits.push({ key, take: TAKERS[key], crossTake: TAKERS[key], ahead: 1, start: found.index, end: found.index + found[0].length });
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  return hits.filter((hit, i) => i === 0 || hit.start >= hits.slice(0, i).reduce((end, h) => Math.max(end, h.end), 0));
}

/** อ่านค่าแรกที่ตัวเลขเริ่ม (ข้ามอักษรคั่น/ไอคอนได้ไม่เกิน maxJunk ตัว) */
function takeFrom(text, from, take, maxJunk) {
  const rest = text.slice(from);
  const digit = rest.search(/\d/);
  if (digit < 0 || digit > maxJunk) return null;
  const hit = take(rest.slice(digit));
  return hit && { value: hit.value, raw: rest.slice(digit, digit + hit.length).trim(), end: from + digit + hit.length };
}

/** ผู้สมัครค่าของแต่ละช่องจากทุกบรรทัด: { key: [{ value, raw, line, confidence }] } */
function collectCandidates(lines) {
  const cands = {};
  const add = (key, found, line, minConfidence = null) => {
    (cands[key] ||= []).push({ value: found.value, raw: found.raw, line, confidence: lines[line].confidence, minConfidence });
  };
  let section = null;
  let sectionStart = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i].text;
    const heading = SECTIONS.find((candidate) => candidate.title.test(text));
    if (heading) { section = heading; sectionStart = i; }
    const hits = labelHits(text, section);
    // แถวตัวเลขคู่ (เฉลี่ย / สูงสุด) ใต้หัวข้อกราฟ เมื่ออ่านแถวชื่อไม่ออก: เรียงตามลำดับเดียวกับ Huawei
    if (!hits.length && section?.avg && i - sectionStart <= 5 && !/[\u0E00-\u0E7F]{3,}/.test(text)) {
      const first = takeFrom(text, 0, TAKERS[section.avg], 4);
      const second = first && takeFrom(text, first.end, TAKERS[section.max], 12);
      if (second) { add(section.avg, first, i); add(section.max, second, i); continue; }
    }
    const inline = hits.map((hit, k) => takeFrom(text.slice(0, hits[k + 1]?.start ?? text.length), hit.end, hit.take, 24));
    hits.forEach((hit, k) => { if (inline[k] && hit.key) add(hit.key, inline[k], i, hit.minConfidence); });
    hits.forEach((hit, r) => {
      if (inline[r] || !hit.key) return;
      const order = Array.from({ length: hit.ahead }, (_, n) => i + 1 + n);
      for (const j of order) {
        if (j < 0 || j >= lines.length) continue;
        let pointer = 0; // แถวชื่อมีหลายช่อง → ตัวเลขในแถวถัดไปเรียงตามลำดับเดียวกัน
        let found = null;
        for (let k = 0; k <= r; k += 1) {
          if (inline[k]) continue;
          const got = takeFrom(lines[j].text, pointer, hits[k].crossTake, 12);
          if (!got) break;
          pointer = got.end;
          if (k === r) found = got;
        }
        if (found) { add(hit.key, found, j, hit.minConfidence); break; }
      }
    });
  }
  // ไม่มีป้ายกำกับ: ใช้รูปแบบที่ชัดเจนเท่านั้น (ค่าสำรอง ลำดับต่ำกว่าค่าที่มีป้าย)
  lines.forEach((line, i) => {
    const km = /(?<![\d.:/])(\d{1,3}[.,]\d{1,2})\s*(?:km|กม)(?!\s*\.?\s*\/)(?!\p{L})/iu.exec(line.text);
    if (km) add('distance_m', { value: Math.round(num(km[1]) * 1000), raw: km[0] }, i), (cands.distance_m.at(-1).fallback = true);
    // ตัวเลขระยะทางตัวใหญ่ใต้หัวข้อกิจกรรม: "5.03" (หน่วย กม. ตัวเล็กมักอ่านเป็น ม/จุดต่อท้าย)
    const big = i < 90 && /^(\d{1,2}[.,]\d{2})\W{0,4}(?:กม|km|ม)?\W{0,3}$/i.exec(line.text);
    if (big && num(big[1]) >= 0.5 && num(big[1]) <= 60) add('distance_m', { value: Math.round(num(big[1]) * 1000), raw: big[1] }, i), (cands.distance_m.at(-1).fallback = true);
    // แถว "00:31:16 317 kcal" ของ Huawei: เวลารวมอยู่หน้าแคลอรี่ (ป้ายระยะเวลาอ่านไม่ออกบ่อย)
    const row = /^(\d{1,2}:\d{2}(?::\d{2})?) \d{2,4} ?kcal/i.exec(line.text);
    if (row) add('duration_s', { value: clockSeconds(CLOCK_RE.exec(row[1]).slice(1, 4)), raw: row[1] }, i), (cands.duration_s.at(-1).fallback = true);
    const kcal = /(?<![\d:.])(\d{2,4}) ?kcal/i.exec(line.text);
    if (kcal) add('calories_kcal', { value: Number(kcal[1]), raw: kcal[0] }, i), (cands.calories_kcal.at(-1).fallback = true);
  });
  return cands;
}

const plausible = (key, value) => !LIMITS[key] || (value >= LIMITS[key][0] && value <= LIMITS[key][1]);

/** เลือกค่าเดียวต่อช่อง: ค่าที่เป็นไปได้ก่อน → มีป้ายกำกับก่อนค่าสำรอง → OCR มั่นใจกว่า → มาก่อน */
function pickCandidate(key, list) {
  // ช่องที่เลย์เอาต์อ่านยาก (เช่นความสูงสะสม) ต้องมั่นใจพอ ไม่งั้นปล่อยว่างให้ผู้ใช้กรอก ดีกว่าค่าที่เป็นไปได้แต่ผิด
  list = list.filter((c) => c.minConfidence == null || (c.confidence ?? 0) >= c.minConfidence);
  if (!list.length) return null;
  const ok = list.filter((c) => plausible(key, c.value));
  const pool = (ok.length ? ok : list).map((c, order) => ({ ...c, order }));
  pool.sort((a, b) => Number(!!a.fallback) - Number(!!b.fallback) || (b.confidence ?? 0) - (a.confidence ?? 0) || a.order - b.order);
  const chosen = pool[0];
  const others = [...new Set(ok.filter((c) => c.value !== chosen.value && (!c.fallback || chosen.fallback)).map((c) => c.raw))];
  return { chosen, others };
}

// ---------- lap ----------
const LAP_ROW = new RegExp(
  String.raw`^\s*(\d{1,3})[\s.)]+${DECIMAL}\s*(?:km|กม)?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s+(\d{1,2})\s*['′’:]\s*(\d{2})(?:\s*["″”]+)?(?:\s+(\d{2,3})\b)?`,
  'i',
);

function parseLaps(lines) {
  const laps = [];
  for (const { text, confidence } of lines) {
    const m = LAP_ROW.exec(text);
    if (!m) continue;
    const distance = Math.round(num(m[2]) * 1000);
    const duration = clockSeconds([m[3], m[4], m[5]]);
    const pace = Number(m[6]) * 60 + Number(m[7]);
    // กันบรรทัดที่บังเอิญหน้าตาคล้าย lap: pace ต้องสอดคล้องกับระยะ/เวลาของ lap เอง
    const computed = paceSecondsPerKm(distance, duration);
    if (!computed || Math.abs(computed - pace) / pace > 0.08) continue;
    laps.push({
      lap_number: Number(m[1]),
      distance_m: distance,
      duration_s: duration,
      pace_s_km: pace,
      avg_hr: m[8] ? Number(m[8]) : null,
      raw: text.trim(),
      confidence,
    });
  }
  // ลำดับ lap ต้องไม่ซ้ำ: ซ้ำ = OCR อ่านผิดหรืออ่านซ้ำ เก็บอันที่ confidence สูงกว่า
  const byNumber = new Map();
  for (const lap of laps) {
    const old = byNumber.get(lap.lap_number);
    if (!old || (lap.confidence ?? 0) > (old.confidence ?? 0)) byNumber.set(lap.lap_number, lap);
  }
  return [...byNumber.values()].sort((a, b) => a.lap_number - b.lap_number);
}

// ---------- อ่านจากภาพเดียว ----------
/**
 * lines: [{ text, confidence }] จาก OCR; imageConfidence: ความมั่นใจรวมของภาพ (0-100)
 * คืน { fields: { key: { value, raw, confidence } }, laps, notes }
 */
/**
 * lines: ผล OCR หลัก; passes: ผล OCR ของโหมดอ่านอื่นของภาพเดียวกัน (ค่าที่หาเจอในโหมดใดโหมดหนึ่งก็ใช้ได้)
 * ตัวเลขใหญ่มักอ่านได้เฉพาะโหมด sparse ส่วนป้ายกำกับอ่านได้ดีกว่าในโหมดอัตโนมัติ
 */
function parseScreenshot(lines, imageConfidence = null, passes = []) {
  const prepare = (set) => set
    .map((l) => ({ text: prepareLine(l.text), confidence: l.confidence ?? imageConfidence }))
    .filter((l) => l.text);
  const sets = [lines, ...passes].map(prepare);
  const clean = sets[0];
  const fields = {};
  const notes = [];
  const round = (c) => (c === null || c === undefined ? null : Math.round(c * 10) / 10);
  const put = (key, value, raw, lineIndex) => {
    fields[key] = { value, raw, confidence: round(clean[lineIndex]?.confidence ?? imageConfidence) };
  };

  for (const set of sets) {
    if (fields.activity_date) break;
    for (let i = 0; i < set.length; i += 1) {
      const found = findDate(set[i].text);
      if (!found) continue;
      fields.activity_date = { value: found.date, raw: set[i].text.slice(found.index, found.index + found.length), confidence: round(set[i].confidence ?? imageConfidence) };
      if (found.ambiguous) notes.push({ field: 'activity_date', code: 'date_ambiguous', message: 'วันที่อาจเป็นเดือน/วันสลับกัน กรุณาตรวจ' });
      const time = findStartTime(set[i].text, found.index + found.length);
      if (time) fields.start_time = { value: time, raw: time.slice(0, 5), confidence: round(set[i].confidence ?? imageConfidence) };
      break;
    }
  }
  if (!fields.start_time) {
    for (const set of sets) {
      const labelled = set.findIndex((l) => /start(ed)?\s*(time)?|เริ่ม/i.test(l.text) && findStartTime(l.text));
      if (labelled < 0) continue;
      const time = findStartTime(set[labelled].text);
      fields.start_time = { value: time, raw: time.slice(0, 5), confidence: round(set[labelled].confidence ?? imageConfidence) };
      break;
    }
  }

  const pooled = {};
  for (const set of sets) {
    for (const [key, list] of Object.entries(collectCandidates(set))) (pooled[key] ||= []).push(...list);
  }
  for (const [key, list] of Object.entries(pooled)) {
    const picked = pickCandidate(key, list);
    if (!picked) continue;
    const { chosen, others } = picked;
    fields[key] = { value: chosen.value, raw: chosen.raw, confidence: round(chosen.confidence ?? imageConfidence) };
    if (others.length) {
      notes.push({ field: key, code: 'multiple_values', message: `พบหลายค่าในภาพ (${[chosen.raw, ...others].join(', ')}) ใช้ค่าที่ OCR มั่นใจกว่า กรุณาตรวจ` });
    }
  }

  const laps = sets.map(parseLaps).sort((a, b) => b.length - a.length)[0];
  if (laps.length) notes.push({ field: 'laps', code: 'laps_found', message: `พบ ${laps.length} lap` });
  return { fields, laps, notes };
}

// ---------- รวมหลายภาพของการวิ่งครั้งเดียว ----------
/** parsed: [{ imageId, confidence, fields, laps, notes }] ช่องเดียวกัน ใช้ค่าจากภาพที่ confidence สูงกว่า */
function mergeScreenshots(parsed) {
  const merged = {};
  const conflicts = [];
  for (const item of parsed) {
    for (const [key, field] of Object.entries(item.fields)) {
      const entry = { ...field, image_id: item.imageId };
      const old = merged[key];
      if (!old) { merged[key] = entry; continue; }
      if (old.value !== entry.value) conflicts.push({ key, kept: old, other: entry });
      if ((entry.confidence ?? 0) > (old.confidence ?? 0)) merged[key] = entry;
    }
  }
  const bestLaps = parsed.map((p) => p.laps).sort((a, b) => b.length - a.length)[0] ?? [];
  return { fields: merged, laps: bestLaps, conflicts };
}

// ---------- ตรวจความสมเหตุสมผล ----------
function checkPlausibility(fields, laps, today) {
  const warnings = [];
  const warn = (field, code, message) => warnings.push({ field, code, message });
  const get = (key) => fields[key]?.value ?? null;

  for (const [key, [min, max, text]] of Object.entries(LIMITS)) {
    const value = get(key);
    if (value !== null && (value < min || value > max)) warn(key, 'out_of_range', `ค่าผิดปกติ (${text}) กรุณาตรวจ`);
  }
  for (const [key, field] of Object.entries(fields)) {
    if (field.confidence !== null && field.confidence < LOW_CONFIDENCE) {
      warn(key, 'low_confidence', `OCR มั่นใจต่ำ (${field.confidence}%) กรุณาตรวจกับภาพต้นฉบับ`);
    }
  }
  const date = get('activity_date');
  if (date && date > today) warn('activity_date', 'future_date', 'วันที่เป็นอนาคต');
  if (date && date < '2000-01-01') warn('activity_date', 'out_of_range', 'วันที่เก่าผิดปกติ');

  const computed = paceSecondsPerKm(get('distance_m'), get('duration_s'));
  const avgPace = get('avg_pace_s_km');
  if (computed && avgPace && Math.abs(computed - avgPace) / avgPace > 0.05) {
    warn('avg_pace_s_km', 'pace_mismatch',
      `Pace ที่อ่านได้ไม่ตรงกับระยะ/เวลา (คำนวณได้ ${Math.floor(computed / 60)}:${two(computed % 60)} /กม.) ระบบไม่แก้ค่าให้ ตรวจว่าช่องไหนอ่านผิด`);
  }
  if (get('avg_hr') !== null && get('max_hr') !== null && get('max_hr') < get('avg_hr')) {
    warn('max_hr', 'hr_order', 'HR สูงสุดต่ำกว่า HR เฉลี่ย');
  }
  if (get('avg_cadence') !== null && get('max_cadence') !== null && get('max_cadence') < get('avg_cadence')) {
    warn('max_cadence', 'cadence_order', 'Cadence สูงสุดต่ำกว่า cadence เฉลี่ย');
  }
  // ช่วงก้าว ≈ ระยะ / จำนวนก้าว (cadence × เวลา) ใช้จับตัวเลขช่วงก้าวที่ OCR อ่านผิด
  const stride = get('stride_length_cm');
  const cadence = get('avg_cadence');
  if (stride && cadence && get('distance_m') && get('duration_s')) {
    const expected = Math.round((get('distance_m') * 100) / ((cadence * get('duration_s')) / 60));
    if (Math.abs(stride - expected) / expected > 0.1) {
      warn('stride_length_cm', 'stride_mismatch',
        `ช่วงก้าวไม่ตรงกับระยะ/cadence/เวลา (คำนวณได้ประมาณ ${expected} ซม.) ระบบไม่แก้ค่าให้ กรุณาตรวจกับภาพ`);
    }
  }
  if (avgPace && get('best_pace_s_km') && get('best_pace_s_km') > avgPace) {
    warn('best_pace_s_km', 'pace_order', 'Pace ที่ดีที่สุดช้ากว่า pace เฉลี่ย');
  }
  if (laps.length && get('distance_m')) {
    const lapTotal = laps.reduce((sum, lap) => sum + (lap.distance_m ?? 0), 0);
    if (lapTotal > get('distance_m') * 1.05) warn('laps', 'lap_total', 'ระยะรวมของ lap มากกว่าระยะทั้งหมด');
  }
  return warnings;
}

const missingFields = (fields) => ALL_FIELDS.filter((key) => !fields[key]);

module.exports = {
  LOW_CONFIDENCE, CORE_FIELDS, ALL_FIELDS, LIMITS,
  parseScreenshot, collectCandidates, prepareLine, mergeScreenshots, checkPlausibility, missingFields, findDate,
};
