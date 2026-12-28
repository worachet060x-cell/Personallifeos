// โมดูล AI Assistant: Ollama ในเครื่อง ไม่มี Cloud
import { showAssistant } from './chat.js';

export default {
  id: 'assistant',
  title: 'AI Assistant',
  icon: 'sparkles',
  description: 'ถามสรุปวันนี้ และสั่งบันทึกน้ำ/รายรับรายจ่ายด้วยภาษาไทย โมเดลรันบนเครื่องคุณเท่านั้น',
  pages: {
    assistant: { title: 'ผู้ช่วย AI', section: 'assistant-page', icon: 'bot', load: () => showAssistant() },
  },
};
