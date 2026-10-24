# Arabic & Code-Switching Workflow Lexicon

Jarvis/Mark is designed to accept spoken instructions in Egyptian Arabic, Modern Standard Arabic (MSA), English, and mixed code-switching.

## 1. Relational Vocabulary

| Arabic Particle / Word | Meaning | Graph Operator / Semantic Intent |
|---|---|---|
| **بعد** / **بعد كده** / **وبعدين** | After / then | `add_step` / sequential progression |
| **قبل** | Before | Insert predecessor step |
| **بين X و Y** | Between X and Y | `insert_between(from=X, to=Y)` |
| **ضيف** / **أضف** / **زود** | Add / insert | Add node or connection |
| **شيل** / **امسح** / **احذف** | Remove / delete | `remove(ref, reconnect=true)` |
| **غير** / **سمي** / **عدل** | Rename / modify | `rename(ref, label)` |
| **وصل** / **اربط** / **رجعه** / **يرجع** | Connect / return | `connect(from, to, edge_label)` |
| **افصل** | Disconnect | `disconnect(from, to)` |
| **لو** / **لو حصل** | If / in case | Decision or conditional branch |
| **لو فشل** / **لو مانفعش** / **لو لأ** | If failed / if no | Condition label `No` or `Failed` |
| **لو نجح** / **لو تمام** / **لو اه** | If success / if yes | Condition label `Yes` or `Success` |
| **البداية** / **ابدأ بـ** | Start with | Workflow entry event (`Start`) |
| **النهاية** / **وفي الآخر** | End / finally | Workflow terminal event (`End`) |
| **اعمل flow جديد** / **flow جديد** | New flow | `intent = new_diagram` |

---

## 2. Code-Switching & Technical Transliterations

Spoken workflow instructions frequently interleave English technical terms inside Arabic grammar:

| Arabic / Spoken Transliteration | Canonical English Label |
|---|---|
| **يوزر كرييشن** / **إنشاء المستخدم** | `User Creation` |
| **فيريفيكيشن** / **التحقق** | `Email Verification` / `Verification` |
| **اكتيفيشن** / **تفعيل الحساب** | `Account Activation` |
| **ويلكم ميسج** / **رسالة الترحيب** | `Welcome Message` |
| **كاستمر بروفايل** / **ملف العميل** | `Create Customer Profile` |
| **فرود تشيك** / **فحص الاحتيال** | `Fraud Check` |
| **بيمنت** / **الدفع** | `Payment` / `Process Payment` |
| **داشبورد** / **لوحة التحكم** | `Dashboard` |
| **واتساب بوت** / **شات بوت** / **شنداب** | `WhatsApp Bot` / `Chatbot Agent` |
| **سي ار ام** / **سيستم** / **سيارة إم** | `CRM System` |

---

## 3. ASR Phonetic Tolerance & Resilience

Because inputs originate from voice recognition (Qwen3-ASR), acoustic confusions occur. The semantic compiler must recognize phonetic similarities in context:

- **"شنداب"** $\to$ WhatsApp agent / Chatbot (`WhatsApp Bot`)
- **"سيارة إم" / "سيست مار"** $\to$ CRM system (`CRM System`)
- **"يكنا العملة"** $\to$ `يقنع العملاء` (Persuade Customers / Lead Engagement)
- **"بكلم تاني"** $\to$ `بكلام تاني` (Alternative Pitch / Follow-up Offer)

When creating a new diagram from an empty graph, map phonetic approximations generously to sensible business steps rather than asking trivial clarifications.
