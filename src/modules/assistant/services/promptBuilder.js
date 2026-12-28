const fs = require('node:fs');
const path = require('node:path');
const { getAiConfig } = require('../../../config/ai');

const SYSTEM = fs.readFileSync(path.join(__dirname, '../prompts/system.th.txt'), 'utf8').trim();
const ROLES = new Set(['user', 'assistant']);

/** ประวัติจากเบราว์เซอร์ถือเป็น untrusted: รับเฉพาะ user/assistant ข้อความล้วน ตัดความยาวและจำนวนรอบ */
function cleanHistory(history) {
  const { historyTurns, maxMessageChars } = getAiConfig();
  if (!Array.isArray(history)) return [];
  return history
    .filter((m) => m && ROLES.has(m.role) && typeof m.content === 'string' && m.content.trim())
    .slice(-historyTurns * 2)
    .map((m) => ({ role: m.role, content: m.content.slice(0, maxMessageChars) }));
}

function build({ summary, history, message }) {
  return [
    { role: 'system', content: `${SYSTEM}\n\n<data>\n${summary}\n</data>` },
    ...cleanHistory(history),
    { role: 'user', content: message },
  ];
}

module.exports = { build, cleanHistory };
