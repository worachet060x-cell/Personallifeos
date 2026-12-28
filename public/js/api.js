// ตัวเรียก API กลาง: แนบ CSRF token และแปลง error ให้อยู่รูปแบบเดียวกัน
let csrfToken = '';

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || 'ติดต่อ server ไม่ได้');
    this.status = status;
    this.code = body?.error?.code;
    this.fields = body?.error?.fields || {};
  }
}

export async function api(method, path, data, retried = false) {
  const headers = {};
  const isFile = data instanceof Blob; // รูปภาพส่งเป็นไฟล์ดิบ ไม่แปลงเป็น JSON
  if (data !== undefined) headers['Content-Type'] = isFile ? data.type : 'application/json';
  if (method !== 'GET') headers['X-CSRF-Token'] = csrfToken;

  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers,
      body: data === undefined || isFile ? data : JSON.stringify(data),
    });
  } catch {
    throw new ApiError(0);
  }

  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (body?.csrfToken) csrfToken = body.csrfToken;

  if (!response.ok) {
    const error = new ApiError(response.status, body);
    // token หมดอายุ (เช่น เปิดหน้าค้างไว้นาน) ขอใหม่แล้วลองอีกครั้งเดียว
    if (error.code === 'CSRF' && !retried) {
      await api('GET', '/auth/csrf');
      return api(method, path, data, true);
    }
    // session หมดอายุระหว่างใช้งาน ให้กลับไปหน้า login
    if (response.status === 401 && path !== '/auth/me' && path !== '/auth/login') {
      window.location.replace('/');
    }
    throw error;
  }
  return body;
}

/** POST แล้วอ่านผลแบบ Server-Sent Events (EventSource ส่ง POST/CSRF ไม่ได้) onEvent(event, data) */
export async function apiStream(path, data, { signal, onEvent }) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify(data),
      signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError(0);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (response.status === 401) window.location.replace('/');
    throw new ApiError(response.status, body);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop();
    for (const block of blocks) {
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const payload = /^data: (.+)$/m.exec(block)?.[1];
      if (event && payload) onEvent(event, JSON.parse(payload));
    }
  }
}
