---
title: SkyPort
emoji: ✈️
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
---

# SkyPort — Flight Booking System (Backend + Web UI)

Backend لمشروع مادة Software Engineering: بحث عن رحلات، حجز كراسي، دفع، إلغاء واسترداد.
مكتوب بـ **FastAPI + SQLite**، وكل الأدوات المستخدمة مجانية ومفتوحة المصدر.

## التشغيل

```bash
python -m venv .venv
# Windows:
.venv\Scripts\activate
# Linux / macOS:
source .venv/bin/activate

pip install -r requirements.txt
uvicorn app.main:app --reload
```

بعد كده افتح:

- الواجهة (الموقع نفسه): <http://127.0.0.1:8000/app/>
- التوثيق التفاعلي (Swagger): <http://127.0.0.1:8000/docs>
- فحص الحالة: <http://127.0.0.1:8000/health>

الواجهة بتتقدم من نفس السيرفر، فمفيش خطوة تانية ولا npm ولا build.

قاعدة البيانات `skyport.db` بتتعمل أوتوماتيك أول تشغيل، ومعاها بيانات تجريبية:
8 مطارات، طائرتين، و200 رحلة على 10 أيام.

**حساب الأدمن:** `admin@skyport.com` / `Admin@123`

**حساب مسافر جاهز للتجربة:** `kareem@skyport.com` / `Test@12345`

**اختبار كامل للـ API** (السيرفر لازم يكون شغال):

```bash
python scripts/smoke_test.py
```

## بنية المشروع

```
app/
  main.py       # الـ routes (HTTP فقط) + التبعيات (auth, admin)
  services.py   # قواعد العمل: التسعير، حجز الكراسي، الدفع، الاسترداد
  database.py   # الاتصال بـ SQLite + الـ schema + البيانات التجريبية
  schemas.py    # أشكال الـ request/response (Pydantic)
  security.py   # تشفير الباسورد + الـ tokens
web/
  index.html    # صفحة واحدة (SPA) بالـ hash routing
  css/styles.css
  js/api.js     # كل نداءات الـ API
  js/app.js     # الراوتر والشاشات
scripts/
  smoke_test.py # اختبار end-to-end لكل الـ flow
```

## شاشات الواجهة

| المسار | الشاشة |
|---|---|
| `#/` | الصفحة الرئيسية + بحث + أشهر الخطوط |
| `#/results` | نتائج البحث + فلاتر (سعر، درجة، وقت) + ترتيب |
| `#/flight/{id}` | بيانات المسافر + خريطة الكراسي + ملخص + طريقة الدفع |
| `#/pay/{ref}` | الدفع (مع عدّاد الـ 15 دقيقة) |
| `#/done/{ref}` | تأكيد الحجز + boarding pass |
| `#/ticket/{ref}` | التذكرة الإلكترونية |
| `#/bookings` | حجوزاتي (تذكرة / دفع / إلغاء) |
| `#/login`, `#/register` | تسجيل الدخول وإنشاء حساب |

الواجهة HTML/CSS/JS خام من غير أي مكتبات خارجية، وكل الرسومات SVG/CSS (مفيش صور جاهزة).

## الـ Endpoints

| Method | Path | الوظيفة | مين يقدر |
|---|---|---|---|
| POST | `/auth/register` | تسجيل حساب | أي حد |
| POST | `/auth/login` | تسجيل دخول → token | أي حد |
| GET | `/airports` | قائمة المطارات | أي حد |
| GET | `/flights?origin=CAI&destination=DXB&date=YYYY-MM-DD&seat_class=ECONOMY` | بحث رحلات | أي حد |
| GET | `/flights/{id}` | تفاصيل رحلة + أسعار الدرجات | أي حد |
| GET | `/flights/{id}/seats` | خريطة الكراسي المتاحة | أي حد |
| POST | `/bookings` | حجز كراسي (PENDING + hold 15 دقيقة) | مسجّل دخول |
| GET | `/bookings` | حجوزاتي | مسجّل دخول |
| GET | `/bookings/{ref}` | تفاصيل حجز | مسجّل دخول |
| POST | `/bookings/{ref}/pay` | دفع | مسجّل دخول |
| POST | `/bookings/{ref}/cancel` | إلغاء + استرداد | مسجّل دخول |
| GET | `/admin/bookings` | كل الحجوزات | أدمن |
| GET | `/admin/refunds` | طلبات الاسترداد | أدمن |
| POST | `/admin/refunds/{id}/approve` | اعتماد استرداد | أدمن |
| GET | `/admin/reports/sales` | تقرير مبيعات | أدمن |
| POST | `/admin/flights` | إضافة رحلة | أدمن |

## قواعد العمل المطبقة

- **السعر:** سعر أساسي × معامل الدرجة (Economy 1.0 / Business 1.9 / First 3.2). إجمالي الحجز = مجموع أسعار الكراسي، من غير ضريبة ولا رسوم.
- **الـ hold:** الكرسي بيتحجز 15 دقيقة قبل الدفع، ولو الدفع مجاش الكرسي بيترجع أوتوماتيك.
- **منع الحجز المزدوج:** تحديث حالة الكراسي بيحصل داخل transaction واحدة (`BEGIN IMMEDIATE`)، فأي كرسي اتاخد في نفس اللحظة بيرجع خطأ 409.
- **الإلغاء:** قبل 72 ساعة أو أكتر → استرداد 90%، من 24 لـ 72 ساعة → 50%، أقل من 24 ساعة → 0%.
- **الدفع محاكاة:** أي بطاقة تنتهي بـ `0000` بتترفض (402)، وغيرها بتتقبل وبيتعمل transaction ref.
- **مفيش تخزين لرقم البطاقة:** بيتخزن آخر 4 أرقام بس.

## ملاحظات

- الـ token بيتخزن في جدول `sessions` (مناسب لمشروع جامعي؛ في الإنتاج يستخدم JWT + انتهاء صلاحية).
- المبالغ بـ `float` للتبسيط؛ في الإنتاج يستخدم `Decimal`.
- الدفع والتذاكر والإشعارات كلها محاكاة داخلية، مفيش اتصال بأي خدمة خارجية.
