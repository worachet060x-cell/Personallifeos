# แผน Personal Life Server 2.0 (Life OS)

| หัวข้อ | ค่า |
|---|---|
| **AI Architecture** | local |
| **Runtime** | Ollama |
| **Cloud** | none |
| ฮาร์ดแวร์เป้าหมาย | RTX 3050 6 GB VRAM, RAM 16 GB |
| Branch | `feature/life-os-2.0` |
| กติกาการทำงานของผู้ช่วย AI | [MASTER_PROMPT.md](MASTER_PROMPT.md) |

เป้าหมาย: เพิ่ม **ผู้ช่วย AI ในเครื่อง** บนฐาน Fitness / Finance / Running ที่มีอยู่ (v0.9.0) โดยไม่ส่งข้อมูลออกนอกเครื่อง
และไม่ทำให้ฟีเจอร์เดิมพังเมื่อ Ollama ปิดอยู่

## 1. งบทรัพยากร

### VRAM (6 GB)
| รายการ | โดยประมาณ |
|---|---|
| Windows + เบราว์เซอร์ (hardware acceleration) | 0.5–1.0 GB |
| น้ำหนักโมเดลหลัก (4B, Q4_K_M) | ~2.5–3.3 GB |
| KV cache (`num_ctx` 4096, `q8_0`) | ~0.3–0.6 GB |
| Compute buffer | ~0.3–0.5 GB |
| **เหลือกันชน** | ≥ 0.5 GB |

ตัวเลขเป็นค่าประมาณ ต้องวัดจริงด้วย `nvidia-smi` และ `ollama ps` แล้วบันทึกลง `docs/AI_BENCHMARK.md`
โมเดล 7B–8B (Q4_K_M ~4.7 GB) แทบไม่เหลือที่ให้ KV cache และ Windows จึงเป็นแค่ตัวเลือกสำรองที่ต้องลดบริบทและพิสูจน์ว่ายังเป็น 100% GPU

### RAM (16 GB)
| รายการ | โดยประมาณ |
|---|---|
| Windows | ~4 GB |
| เบราว์เซอร์ | ~2–3 GB |
| MariaDB (XAMPP) | ~0.5–1 GB |
| Node.js (Express + Tesseract worker + sharp) | ~0.5–1 GB |
| Ollama (ส่วน CPU/mmap ของโมเดล) | ~1–3 GB |
| **เผื่อ** | ≥ 4 GB |

### ค่า Ollama ที่ใช้ (ตั้งเป็น Environment Variables ของ Windows ก่อนเปิด Ollama)
```
OLLAMA_HOST=127.0.0.1:11434
OLLAMA_MAX_LOADED_MODELS=1
OLLAMA_NUM_PARALLEL=1
OLLAMA_KEEP_ALIVE=2m
OLLAMA_FLASH_ATTENTION=1
OLLAMA_KV_CACHE_TYPE=q8_0
```
ตัวแปรของแอป (ใน `.env`): `AI_ENABLED`, `OLLAMA_URL`, `AI_MODEL`, `AI_NUM_CTX=4096`, `AI_NUM_PREDICT=512`, `AI_TIMEOUT_MS=90000`, `AI_QUEUE_MAX=3`
(ดู `.env.example`)

## 2. สถาปัตยกรรม

```
Browser ──/api/assistant──> Express (auth, CSRF, rate limit)
                               │
                               ├─ queue (concurrency 1) ─> ollamaClient ─> Ollama @127.0.0.1:11434 ─> GPU
                               ├─ toolRegistry (allowlist) ─> services เดิม (fitness/finance/running) ─> MariaDB
                               └─ draftService (ร่างรอยืนยัน) ─> ผู้ใช้กดยืนยัน ─> endpoint เดิม
```
- ไม่มีเส้นทางใดออกอินเทอร์เน็ต (Cloud: none)
- AI เป็นโมดูลใหม่ `src/modules/assistant/` ตามรูปแบบใน `docs/ARCHITECTURE.md`
- OCR ของ Running ยังเป็น Tesseract.js ในเครื่อง

## 3. Milestones

| # | งาน | เกณฑ์เสร็จ |
|---|---|---|
| A0 | ตั้งค่าพื้นฐาน: เอกสารนี้ + Master Prompt + ตัวแปร `.env` | **เสร็จ** |
| A1 (**เสร็จ** โค้ด+เทสต์ ยังไม่วัดบน GPU จริง) | `ollamaClient` + `resourceGuard` + `queue` + `GET /api/assistant/status` (บอกว่า Ollama/โมเดลพร้อมไหม) และ `docs/AI_BENCHMARK.md` จากการวัดจริง | เทสต์ผ่านด้วย Ollama จำลอง; เปิดแอปได้ปกติเมื่อ Ollama ปิด |
| A2 (**เสร็จ**) | แชตสตรีมมิง (SSE) ตอบจากสรุปข้อมูลของผู้ใช้: Fitness/Finance/Running แบบอ่านอย่างเดียว | ตอบภาษาไทย, ตัดบริบทตามงบ, ไม่หลุดข้อมูลข้ามบัญชี |
| A3 (**เสร็จเฉพาะน้ำดื่มและรายรับรายจ่าย** อาหาร/ซ้อมยังไม่ทำ) | Tools แบบ **ร่าง → ยืนยัน**: บันทึกอาหาร, น้ำ, ค่าใช้จ่าย, การซ้อม จากประโยคภาษาไทย | แยกฟิลด์ถูก ≥ 90% บนชุดทดสอบ 20 ประโยค; ไม่มีการเขียนโดยไม่ยืนยัน |
| A4 | Running: ใช้ LLM ช่วยจัดผล OCR ให้เป็นฟอร์ม (ไม่แทน Tesseract) | ผ่านหน้าตรวจเดิม ไม่บันทึกอัตโนมัติ |
| A5 | สรุปรายสัปดาห์/เดือน และค้นหา (FULLTEXT ก่อน ค่อยพิจารณา embedding) | ไม่เกินงบ VRAM/RAM |
| A6 | Hardening: เทสต์ prompt injection, rate limit, การแยกผู้ใช้, regression `npm test` | ผ่านทั้งหมด |

ลำดับแนะนำ: A1 → A2 → A3 → A6(ส่วนที่เกี่ยวข้อง) → A4 → A5

## 4. ความเสี่ยงและวิธีรับมือ
| ความเสี่ยง | รับมือ |
|---|---|
| โมเดลล้นไปใช้ RAM ทำให้ช้ามาก | ตรวจ `ollama ps` ต้อง 100% GPU, ลด `num_ctx`/ลดขนาดโมเดล, `resourceGuard` แจ้งเตือน |
| ภาษาไทยใช้ token มาก บริบทเต็มเร็ว | ส่งเฉพาะสรุป, ตัดประวัติอัตโนมัติ |
| โมเดลเล็กตอบเพี้ยน/แต่งตัวเลข | ตัวเลขคำนวณด้วย SQL/โค้ด โมเดลทำหน้าที่เรียบเรียง + แยกฟิลด์; ทุกการเขียนต้องยืนยัน |
| เกมหรือแอปอื่นแย่ง VRAM | `KEEP_ALIVE` สั้น, `/status` แจ้งเมื่อโหลดโมเดลไม่ได้ |
| ตอบช้าเมื่อโหลดเย็น | แสดงสถานะ "กำลังโหลดโมเดล" และ streaming |
| ผู้ใช้เปิด port Ollama ออกนอกเครื่อง | บังคับ loopback, เอกสารเตือนห้ามผ่าน tunnel |

## 5. ที่ยังไม่ได้ทำ / ไม่ได้ยืนยัน
- ยังไม่ได้ทดสอบกับ GPU จริง ตัวเลข VRAM/RAM และ token/วินาทีเป็นค่าประมาณ ต้องวัดบนเครื่อง RTX 3050 ของคุณ
- ยังไม่ได้เลือกโมเดลเฉพาะรุ่น: ให้เลือกตามเกณฑ์ใน MASTER_PROMPT ข้อ 3 หลังวัดผล
- ยังไม่ได้เขียนโค้ด `src/modules/assistant/` (อยู่ใน A1 เป็นต้นไป)
