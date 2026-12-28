// ผู้ช่วย AI (Ollama ในเครื่อง) เรียกหลัง requireAuth แล้ว ทุก route จึงต้อง login อัตโนมัติ
const c = require('./controllers/assistantController');
const { assistantLimiter } = require('../../middleware/rateLimits');

module.exports = function registerAssistant(router) {
  router.get('/assistant/status', c.status);
  router.post('/assistant/chat', assistantLimiter, c.sendChat);
  router.post('/assistant/drafts/:id/confirm', c.confirmDraft);
  router.delete('/assistant/drafts/:id', c.discardDraft);
};
