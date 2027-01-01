# Tesla Cloudbox

[English](README.md) | **ภาษาไทย**

ดู YouTube บน **browser ของ Tesla** โดยให้เครื่อง Linux ที่บ้านเป็นคนเปิดเว็บ แล้วส่งภาพกับเสียงไปที่จอรถผ่านอินเทอร์เน็ต แตะจอรถแล้วสั่งงานได้เหมือนเปิดเว็บเอง ไม่ต้องมีกล่องหรือมือถือในรถ และไม่ต้องติดตั้งอะไรในรถ

![กำลังดู YouTube บนจอ Tesla Model 3](docs/screenshots/car-watch.jpg)

> [!WARNING]
> **สำหรับผู้โดยสาร หรือใช้ตอนจอดรถเท่านั้น** คนขับห้ามดูหรือแตะจอขณะขับ โปรเจกต์นี้ไม่ได้ล็อกวิดีโอตอนรถวิ่ง โปรดปฏิบัติตามกฎจราจร

เป็นโปรเจกต์ส่วนตัว ไม่มีส่วนเกี่ยวข้องกับ Tesla, YouTube หรือ Tailscale ถ้าอยากใช้มือถือ Android เก่าในรถแทน ดู [Tesla Android Box](https://github.com/thana19/tesla-android-box)

## ความสามารถ

- **กดเริ่มแล้วดูต่อจากที่ค้างไว้** หน้าหลักจำวิดีโอล่าสุดและนาทีที่ดูถึง
- **ภาพ 30 fps พร้อมเสียงตรงปาก** H.264 + Opus ผ่าน HTTPS เส้นเดียว
- **รับมือเน็ตไม่นิ่ง** ลดและเพิ่ม bitrate เอง (400-1200 kbps) ปรับที่พักเสียงเอง และต่อใหม่เองเมื่อหลุด
- **แตะ เลื่อน และพิมพ์** ด้วยแป้นพิมพ์ของรถ พิมพ์ไทยได้
- **ปุ่มลัด** เพิ่ม ลบ จัดลำดับได้ จะให้เปิดบน Cloudbox หรือเปิดตรงใน browser ของรถ (เว็บที่ต้องใช้ไมค์) ก็ได้
- **หยุดวิดีโอเอง** เมื่อไม่มีจอไหนดูอยู่ 30 วินาที
- **จับคู่ด้วย PIN 6 หลักครั้งเดียว** ใส่ผิด 5 ครั้งล็อก 15 นาที และสั่งลืมทุกเครื่องได้
- **browser เข้าเครือข่ายในบ้านไม่ได้** มีไฟร์วอลล์แยกของตัวเอง

## ตัวอย่างหน้าจอ

| หน้าหลักในรถ (กลางคืน) | หน้าหลัก (กลางวัน) |
|---|---|
| ![หน้าหลักบนจอรถ](docs/screenshots/car-home.jpg) | ![หน้าหลักตอนกลางวัน](docs/screenshots/home-day.png) |

| ใส่ PIN ครั้งแรก | เพิ่มปุ่มลัด |
|---|---|
| ![หน้าใส่ PIN](docs/screenshots/pin.png) | ![เพิ่มเว็บ](docs/screenshots/add-site.png) |

## สิ่งที่ต้องมี

| รายการ | รายละเอียด |
|---|---|
| เครื่อง Linux | เปิดทิ้งไว้ มี Docker กับ Compose · ไม่ต้องมีการ์ดจอ · ใช้จริงบน notebook Ryzen 5, RAM 8 GB (กิน CPU ราว 1-2 จาก 8 thread, RAM ราว 0.7 GB) และเคยรันบน ARM64 |
| เน็ตบ้าน | อัปโหลดเกิน 2 Mbps แบบนิ่ง ๆ |
| รถ | Tesla ที่มี web browser และมีเน็ตในรถ · **ทดสอบแล้วเฉพาะ Model 3 Highland** |
| บัญชี Tailscale | ใช้ [Funnel](https://tailscale.com/kb/1223/funnel) เป็นทางเข้าแบบ HTTPS ไม่ต้องเปิดพอร์ตที่ router |

เน็ตในรถใช้ราว 0.5-0.6 GB ต่อชั่วโมง (คำนวณจาก bitrate สูงสุด)

## วิธีใช้งาน

### 1. ติดตั้งบนเครื่อง Linux

```sh
git clone https://github.com/thana19/tesla-cloudbox.git
cd tesla-cloudbox
cp deploy/.env.example deploy/.env      # ตั้งชื่อเครื่องและ RAM ในไฟล์นี้
docker compose -f deploy/compose.yml build
docker compose -f deploy/compose.yml up -d
```

ตอนนี้เข้าได้จากเครื่องนั้นเท่านั้น ที่ http://localhost:18480 ถ้าเป็นเครื่องไม่มีจอ ให้เปิดผ่าน SSH จากคอมพิวเตอร์อีกเครื่อง

```sh
ssh -N -L 18480:127.0.0.1:18480 <user>@<เครื่อง-linux>
```

### 2. ใส่ PIN และล็อกอิน

ดู PIN ของคุณ

```sh
docker exec tesla-cloudbox-box-1 cat /data/pairing.json
```

เปิดหน้าเว็บ ใส่ PIN กด **เริ่ม** แล้วล็อกอิน YouTube ถ้าต้องการ แนะนำให้ใช้ **บัญชี Google แยก** เพราะใครที่จับคู่แล้วจะใช้บัญชีนี้ได้

### 3. เปิดให้รถเข้าถึง

```sh
docker compose -f deploy/compose.yml -f deploy/funnel.yml up -d
docker exec -it tesla-cloudbox-tunnel-1 tailscale up --hostname=cloudbox --accept-dns=false
docker exec -it tesla-cloudbox-tunnel-1 tailscale funnel --bg http://net:8080
```

คำสั่งที่สองจะให้ลิงก์สำหรับล็อกอิน Tailscale ส่วนคำสั่งที่สามจะบอกที่อยู่เว็บ เช่น `https://cloudbox.<tailnet>.ts.net` ทั้งสองคำสั่งทำครั้งเดียว

> ที่อยู่นี้เปิดได้จากทั้งอินเทอร์เน็ต มีแค่ PIN กั้นอยู่ อย่าเผยแพร่ที่อยู่และ PIN

### 4. ในรถ

1. เปิดที่อยู่นั้นใน browser ของรถ แล้วใส่ PIN (ครั้งเดียว) กดดาวเก็บเป็นรายการโปรดไว้
2. กด **เริ่ม** เพื่อดู YouTube ต่อ หรือกดปุ่มลัด
3. ถ้าเสียงยังไม่มา กด **แตะเพื่อเปิดเสียง** ที่แถบล่าง
4. แถบล่างมี หน้าหลัก, ย้อนกลับ, ค้นหา, เสียง, เมนู

### ปิด

```sh
docker compose -f deploy/compose.yml -f deploy/funnel.yml down
```

**ห้ามใส่ `-v`** เพราะจะลบการล็อกอิน การจับคู่ และ PIN

## อัปเดตและเปิดเองตอนบูต

**ทดสอบก่อน (UAT):** clone ไว้อีกโฟลเดอร์ แล้วใน `deploy/compose.yml` เปลี่ยน `name:`, ชื่อ image และพอร์ต `18480` ไม่ให้ชนกับตัวจริง จากนั้น build และลองผ่าน SSH

**ตัวจริง (PRD):** ทำตอนไม่มีใครดู

```sh
docker tag tesla-cloudbox:dev tesla-cloudbox:previous   # ไว้ย้อนกลับ
git pull
docker compose -f deploy/compose.yml build
docker compose -f deploy/compose.yml -f deploy/funnel.yml up -d
```

แล้วโหลดหน้าเว็บในรถใหม่ 1 ครั้ง

**เปิดเองหลังเปิดเครื่อง** (systemd, โค้ดต้องอยู่ที่ `~/tesla-cloudbox`)

```sh
sudo loginctl enable-linger $USER
sh deploy/autostart/install.sh
```

**ตั้งปุ่มลัดเริ่มต้นเอง:** สร้าง `server/links.local.json` ก่อน build

```json
[{ "id": "news", "name": "News", "url": "https://news.example.com/", "direct": false }]
```

## ผลที่วัดได้

Model 3 Highland ใช้เน็ตในรถ เครื่องอยู่ที่บ้านในไทย

| เรื่อง | ผล |
|---|---|
| ความลื่นตอนขับ 18.9 นาที | ค่ากลาง 30 fps เสียงขาด 11 ครั้ง (0.58 ต่อนาที) |
| ขับอีกรอบ 12 นาที | 30 fps เสียงขาด 0.75 ต่อนาที ภาพหยุดเกิน 2 วินาที 2 ครั้ง |
| ภาพช้ากว่าเครื่องที่บ้าน (ตอนจอด) | ราว 0.9 วินาที |

การแก้ภาพค้างหลังเน็ตสะดุดในรุ่นล่าสุดทดสอบแบบจำลองแล้ว แต่ยังไม่ได้วัดตอนขับ

## ข้อจำกัด

- เน็ตในรถขาดเมื่อไหร่ ภาพก็ค้าง แล้วกลับมาเองเมื่อเน็ตมา
- ดูได้ทีละจอ จอใหม่จะเข้ามาแทนจอเดิม
- ภาพกว้าง 960 px ไม่คมเท่าเปิดตรง
- วิดีโอที่มีระบบกันคัดลอก (Netflix, Disney+ ฯลฯ) ใช้ไม่ได้ และจะไม่ทำทางเลี่ยง
- เว็บที่เปิดผ่าน Cloudbox ใช้ไมค์ กล้อง และดาวน์โหลดไม่ได้

## หลักการทำงาน

```text
จอรถ (browser) ── HTTPS / WebSocket ── Tailscale Funnel ── Cloudbox ที่บ้าน
   วาดภาพ H.264 (WebCodecs)                                 Chromium บนจอเสมือน
   เล่นเสียง Opus                                            GStreamer จับภาพ + เสียง
   ส่งการแตะกลับ ───────────────────────────────────────►   Chrome DevTools Protocol
```

**เทคโนโลยี:** Node.js, Chromium, GStreamer (x264 + Opus), Xvfb, PulseAudio, Docker, Tailscale Funnel หน้าเว็บเป็น JavaScript ล้วน

| โฟลเดอร์ | หน้าที่ |
|---|---|
| `server/` | เว็บและ WebSocket, PIN, ปุ่มลัด, ดูต่อ, ปรับ bitrate |
| `browser/` | คุม Chromium |
| `media/` | จับภาพและเสียง |
| `web/home/` | หน้าหลัก, หน้าใส่ PIN, แป้นพิมพ์ |
| `web/player/` | ภาพ เสียง และการแตะบนจอรถ |
| `deploy/` | Docker, ไฟร์วอลล์, Funnel, เปิดเองตอนบูต |
| `docs/adr/` | เหตุผลของการตัดสินใจสำคัญ |

เทสต์: `npm install && npm test`

## เครดิตและสัญญาอนุญาต

[MIT](LICENSE) · `web/player/` ดัดแปลงจาก [WebMirror](https://github.com/danyk20/WebMirror) ของ Daniel Košč ([MIT](web/player/LICENSE-webmirror.txt)) · ฟอนต์ Anuphan ใช้ [OFL](web/home/fonts/OFL.txt)
