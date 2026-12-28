// สรุปข้อมูลของผู้ใช้เป็นข้อความสั้นๆ ให้โมเดลอ่าน (ไม่ส่งข้อมูลดิบ) ตัวเลขทั้งหมดคำนวณโดย SQL/โค้ด ไม่ใช่โมเดล
const { bangkokDate, addDays } = require('../../../utils/date');
const dashboardService = require('../../fitness/services/dashboardService');
const financeService = require('../../finance/services/financeService');
const runningAnalytics = require('../../running/services/analyticsService');

const baht = (n) => Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const km = (m) => (Number(m) / 1000).toFixed(1);
const safe = async (task) => { try { return await task(); } catch { return null; } };
// ชื่ออาหาร/หมวดเป็นข้อมูลจากผู้ใช้ ตัดอักขระควบคุมและความยาวก่อนเข้า prompt
const clean = (value) => String(value ?? '').replace(/[\u0000-\u001f<>]/g, ' ').slice(0, 60);

async function buildSummary(userId) {
  const today = bangkokDate();
  const [fit, fin, run] = await Promise.all([
    safe(() => dashboardService.getDashboard(userId, today)),
    safe(() => financeService.getSummary(userId, { period: 'month', date: today })),
    safe(() => runningAnalytics.getDashboard(userId, { from: addDays(today, -30), to: today }, today)),
  ]);

  const lines = [`วันนี้: ${today}`];
  if (fit) {
    const goal = fit.goal?.calories_kcal;
    lines.push(`อาหารวันนี้: ${fit.totals.calories_kcal} กิโลแคลอรี่${goal ? ` (เป้า ${goal})` : ''}, โปรตีน ${fit.totals.protein_g} ก., คาร์บ ${fit.totals.carbs_g} ก., ไขมัน ${fit.totals.fat_g} ก.`);
    const meals = fit.meals.filter((m) => m.items.length).map((m) => `${m.type}: ${m.items.map(clean).join(', ')}`);
    if (meals.length) lines.push(`มื้อที่กินแล้ว: ${meals.join(' | ')}`);
    lines.push(`น้ำวันนี้: ${fit.water_ml} มล.${fit.goal?.water_ml ? ` (เป้า ${fit.goal.water_ml})` : ''}`);
    if (fit.weight.current_kg) lines.push(`น้ำหนักล่าสุด: ${fit.weight.current_kg} กก.${fit.weight.target_kg ? ` (เป้า ${fit.weight.target_kg})` : ''}`);
    if (fit.workouts.length) lines.push(`ซ้อมวันนี้: ${fit.workouts.map((w) => `${clean(w.name)} ${w.sets} เซ็ต`).join(', ')}`);
  }
  if (fin) {
    const t = fin.totals;
    lines.push(`การเงินเดือนนี้: รายรับ ${baht(t.income)}, รายจ่าย ${baht(t.expense)}, สุทธิ ${baht(t.net)} บาท; เงินคงเหลือ ${baht(fin.position.balance)}, เงินเก็บ ${baht(fin.position.savings)} บาท`);
    const top = fin.expense_by_category.slice(0, 3).map((c) => `${clean(c.name)} ${baht(c.total)}`);
    if (top.length) lines.push(`รายจ่ายสูงสุด: ${top.join(', ')}`);
  }
  if (run) {
    lines.push(`วิ่งสัปดาห์นี้ ${run.this_week.activities} ครั้ง ${km(run.this_week.distance_m)} กม.; เดือนนี้ ${run.this_month.activities} ครั้ง ${km(run.this_month.distance_m)} กม.`);
  }
  return lines.join('\n');
}

module.exports = { buildSummary };
