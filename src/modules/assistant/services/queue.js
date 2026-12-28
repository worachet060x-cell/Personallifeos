// คิวเดียว (single-flight): ยิงเข้า Ollama ทีละคำขอ กัน VRAM 6GB ล้นจากการรันขนาน
const HttpError = require('../../../utils/httpError');

let running = false;
const waiting = [];

function size() {
  return waiting.length + (running ? 1 : 0);
}

/** รอคิว แล้วคืน release() ต้องเรียกเสมอเมื่อเสร็จ (ใช้ try/finally) เกิน max คนรอ -> 429 */
function acquire(maxWaiting) {
  if (!running) {
    running = true;
    return Promise.resolve(release);
  }
  if (waiting.length >= maxWaiting) {
    throw new HttpError(429, 'ผู้ช่วย AI กำลังยุ่ง ลองใหม่อีกครู่');
  }
  return new Promise((resolve) => waiting.push(resolve));
}

function release() {
  const next = waiting.shift();
  if (next) next(release);
  else running = false;
}

module.exports = { acquire, size };
