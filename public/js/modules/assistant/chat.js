// หน้าแชตผู้ช่วย AI: สตรีมคำตอบ, ปุ่มหยุด, ร่างที่ต้องกดยืนยัน ข้อความทั้งหมดใส่ด้วย textContent
import { api, apiStream } from '../../api.js';
import { $, el, icons } from '../../ui.js';

const SUGGESTIONS = [
  'วันนี้กินไปกี่แคลอรี่แล้ว',
  'สรุปรายจ่ายเดือนนี้',
  'ดื่มน้ำ 300 มล.',
  'กินข้าวมันไก่ 60 บาท',
  'สัปดาห์นี้วิ่งไปเท่าไหร่',
];

let built = false;
let history = [];
let controller = null;
const view = {};

function build() {
  const root = $('#assistant-page');
  view.banner = el('div', { class: 'ai-banner', role: 'status' });
  view.log = el('div', { class: 'ai-log', role: 'log', 'aria-live': 'polite', 'aria-label': 'บทสนทนา' });
  view.chips = el('div', { class: 'ai-chips' }, SUGGESTIONS.map((text) => el('button', { type: 'button', class: 'chip', onclick: () => send(text) }, text)));
  view.input = el('textarea', { class: 'ai-input', rows: '1', maxlength: '1000', placeholder: 'พิมพ์ถามหรือสั่งบันทึก…', 'aria-label': 'ข้อความ' });
  view.send = el('button', { type: 'submit', class: 'primary ai-send', 'aria-label': 'ส่ง' }, el('i', { 'data-lucide': 'send' }));
  view.stop = el('button', { type: 'button', class: 'ai-stop', hidden: true, 'aria-label': 'หยุด', onclick: () => controller?.abort() }, el('i', { 'data-lucide': 'square' }));
  view.form = el('form', { class: 'ai-form', onsubmit: (event) => { event.preventDefault(); send(view.input.value); } }, view.input, view.stop, view.send);
  view.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); send(view.input.value); }
  });
  view.input.addEventListener('input', () => { view.input.style.height = 'auto'; view.input.style.height = `${Math.min(view.input.scrollHeight, 160)}px`; });
  root.replaceChildren(view.banner, view.log, view.chips, view.form,
    el('p', { class: 'muted note ai-foot' }, 'โมเดลรันบนเครื่องของคุณ ข้อมูลไม่ออกอินเทอร์เน็ต · AI บันทึกข้อมูลเองไม่ได้ ต้องกดยืนยันทุกครั้ง · คำตอบอาจผิดพลาด โปรดตรวจตัวเลขสำคัญ'));
  built = true;
}

async function loadStatus() {
  view.banner.className = 'ai-banner';
  try {
    const s = await api('GET', '/assistant/status');
    const problems = [...(s.enabled ? [] : [`ผู้ช่วย AI ยังไม่เปิด: ${s.reason}`]), ...s.warnings];
    if (s.enabled && s.reachable && s.modelInstalled && !problems.length) {
      view.banner.classList.add('ok');
      const gpu = s.loaded ? ` · GPU ${s.loaded.gpuPercent}% · VRAM ${s.loaded.vramGb} GB` : ' · ยังไม่โหลดเข้า GPU (โหลดตอนถามครั้งแรก)';
      view.banner.replaceChildren(el('i', { 'data-lucide': 'cpu' }), el('span', {}, `${s.model}${gpu}`));
      setDisabled(false);
    } else {
      view.banner.classList.add('warn');
      view.banner.replaceChildren(el('i', { 'data-lucide': 'triangle-alert' }), el('span', {}, problems.join(' · ') || 'เชื่อมต่อ Ollama ไม่ได้'));
      setDisabled(!s.enabled || !s.reachable || !s.modelInstalled);
    }
  } catch (error) {
    view.banner.classList.add('warn');
    view.banner.replaceChildren(el('span', {}, error.message));
  }
  icons();
}

function setDisabled(disabled) {
  view.input.disabled = disabled;
  view.send.disabled = disabled;
}

function addMessage(role, text = '') {
  const body = el('div', { class: 'ai-text' }, text);
  const row = el('div', { class: `ai-msg ${role}` }, body);
  view.log.append(row);
  view.log.scrollTop = view.log.scrollHeight;
  return { row, body };
}

function addDraft(row, draft) {
  const message = el('span', { class: 'grow' }, draft.label);
  const status = el('p', { class: 'form-message', role: 'alert' });
  const card = el('div', { class: 'ai-draft' });
  const finish = (text, ok) => {
    card.replaceChildren(el('i', { 'data-lucide': ok ? 'circle-check' : 'circle-x' }), el('span', {}, text));
    card.classList.add(ok ? 'done' : 'cancelled');
    icons();
  };
  const confirm = el('button', { type: 'button', class: 'primary' }, 'ยืนยันบันทึก');
  const cancel = el('button', { type: 'button' }, 'ยกเลิก');
  confirm.addEventListener('click', async () => {
    confirm.disabled = cancel.disabled = true;
    try {
      await api('POST', `/assistant/drafts/${draft.id}/confirm`, {});
      finish(`บันทึกแล้ว: ${draft.label}`, true);
    } catch (error) {
      status.textContent = error.message;
      confirm.disabled = cancel.disabled = false;
    }
  });
  cancel.addEventListener('click', async () => {
    cancel.disabled = confirm.disabled = true;
    try { await api('DELETE', `/assistant/drafts/${draft.id}`); } catch { /* หมดอายุไปแล้วก็ถือว่ายกเลิก */ }
    finish('ยกเลิกแล้ว', false);
  });
  card.append(el('div', { class: 'ai-draft-head' }, el('i', { 'data-lucide': 'file-pen-line' }), message), el('div', { class: 'ai-draft-actions' }, confirm, cancel), status);
  row.append(card);
  icons();
}

async function send(raw) {
  const text = raw.trim();
  if (!text || controller) return;
  view.input.value = '';
  view.input.style.height = 'auto';
  view.chips.hidden = true;
  addMessage('user', text);
  const reply = addMessage('assistant');
  reply.row.classList.add('thinking');
  let answer = '';
  controller = new AbortController();
  view.send.hidden = true;
  view.stop.hidden = false;
  try {
    await apiStream('/assistant/chat', { message: text, history: history.slice(-12) }, {
      signal: controller.signal,
      onEvent: (event, data) => {
        if (event === 'status') reply.body.textContent = data.text;
        if (event === 'token') {
          reply.row.classList.remove('thinking');
          answer += data.text;
          reply.body.textContent = answer;
          view.log.scrollTop = view.log.scrollHeight;
        }
        if (event === 'draft') addDraft(reply.row, data);
        if (event === 'error') { reply.row.classList.add('error'); answer += `${answer ? '\n' : ''}⚠ ${data.message}`; reply.body.textContent = answer; }
      },
    });
  } catch (error) {
    if (error.name === 'AbortError') answer += answer ? '\n(หยุดแล้ว)' : '(หยุดแล้ว)';
    else { reply.row.classList.add('error'); answer = error.message; }
    reply.body.textContent = answer;
  } finally {
    reply.row.classList.remove('thinking');
    if (!answer) reply.body.textContent = '(ไม่มีคำตอบ)';
    history.push({ role: 'user', content: text }, { role: 'assistant', content: answer.slice(0, 1000) });
    controller = null;
    view.send.hidden = false;
    view.stop.hidden = true;
    view.input.focus();
    loadStatus();
  }
}

export function showAssistant() {
  if (!built) build();
  icons();
  return loadStatus();
}
