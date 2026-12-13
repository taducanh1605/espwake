# ESP32 Wake Free Tunnel Relay (Khuyên dùng — Không cần chỉnh Router)

Giải pháp điều khiển PC từ xa miễn phí qua Cloudflare Worker (`*.workers.dev`), **được khuyến nghị sử dụng** để tránh hoàn toàn việc mở port trên router, CGNAT hay cài đặt DDNS phức tạp. Không cần thẻ tín dụng, không cần tên miền riêng, hỗ trợ HTTPS hợp lệ cho **ESPWake**.

## Cách 1 — Cài đặt 1-Click trên Web (Khuyên dùng cho mọi người dùng)

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/taducanh1605/espwake/tree/main/tunnel-worker)

1. **Đăng nhập GitHub TRƯỚC, rồi tới Cloudflare (rất quan trọng):** Đăng nhập sẵn vào [GitHub](https://github.com/login) **trước**, sau đó đăng nhập vào [Cloudflare](https://dash.cloudflare.com/login). Nếu không đăng nhập GitHub trước khi deploy, Cloudflare sẽ yêu cầu rất nhiều bước cấp quyền phức tạp.
2. **Tạo Tunnel riêng:** Nhấn nút **Deploy to Cloudflare** ở trên (hoặc nút **2. 1-Click Setup on Cloudflare (Free)** ngay trong trang cấu hình ESP32), giữ nguyên tùy chọn tích sẵn và bấm **Create and Deploy**.
3. **Lấy link Tunnel nếu lỡ đóng tab:** Mở [Cloudflare Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) (hoặc nút **Find My Tunnel Link on Cloudflare** trên ESP32) → bấm vào `esp32-wake-tunnel` → copy đường dẫn `https://esp32-wake-tunnel.<tên-của-bạn>.workers.dev`.

## Ghép nối bằng mã PIN 6 số (WPS)

1. Dán đường dẫn `https://...workers.dev` vào mục **Remote Access via Tunnel** trên trang cấu hình ESP32 (hoặc bấm **Paste Link**).
2. Bấm **Open WPS Pairing Page** → bấm **Get 6-Digit WPS PIN (3 min)** để nhận **mã PIN 6 chữ số** (có nút **Copy PIN**).
3. Nhập 6 chữ số vào trang ESP32 và bấm **Pair & Connect Tunnel**.
4. Khi trạng thái chuyển sang `Connected`, dán đường dẫn `https://...workers.dev` vào ứng dụng **ESPWake** — điều khiển được từ mọi mạng Wi-Fi / 4G / 5G mà không cần động vào router.

## Tùy chọn bảo mật nâng cao (Không bắt buộc): Khóa trang lấy PIN (`PAIR_ADMIN_TOKEN`)

Sau khi ghép nối xong lần đầu, trang `/_tunnel/pair` đã **tự động khóa vĩnh viễn** để người khác không thể ghép thêm mạch vào Worker của bạn. Nếu muốn khóa thêm trang lấy mã PIN bằng mật khẩu riêng ngay từ lúc chưa ghép nối (chỉ bấm chuột trên web Cloudflare, không cần dòng lệnh):

1. Mở [Cloudflare Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) → chọn `esp32-wake-tunnel` → vào **Settings** → **Variables and Secrets**.
2. Bấm **Add** → chọn kiểu **Secret** → đặt Variable name là **`PAIR_ADMIN_TOKEN`** → nhập mật khẩu bí mật bạn muốn → bấm **Save and Deploy**.
3. Từ giờ khi mở `/_tunnel/pair`, trình duyệt sẽ hiện sẵn ô nhập mật khẩu để mở khóa và lấy mã PIN 6 số (chú ý nếu bạn vừa ghép xong Worker đang kết nối sẵn, Cloudflare cần tối đa ~5 phút để áp dụng giao diện/secret mới cho kết nối WebSocket đang mở).

## Tùy chọn cho lập trình viên — CLI (Wrangler)

```bash
cd tunnel-worker
npx wrangler login
npx wrangler deploy
```

## Ghi chú bảo mật
- Tunnel chỉ cho phép đi qua các đường dẫn điều khiển/trạng thái an toàn: `/status`, `/stt`, `/wake`, `/pw`, `/shutdown`, `/sd`, `/fsd`, `/api/identity`, `/api/endpoints`, và `/api/remote`.
- Trang cấu hình quản trị (`/`, `/login`, `/api/config`, `/api/firmware/*`, `/api/tunnel/*`) và lệnh xóa toàn bộ cài đặt (`/reset`, `/api/reset`, `/rs`) bị **chặn hoàn toàn (`404`)** trên Tunnel.
- Sau khi ghép nối thành công, `/_tunnel/claim` tự khóa cho đến khi chính ESP32 gửi yêu cầu ngắt ghép nối đã xác thực (`POST /_tunnel/unpair`).
