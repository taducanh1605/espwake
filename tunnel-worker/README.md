# ESP32 Wake Free Tunnel Relay (Cloudflare Worker + Durable Object)

Free, zero-client-install HTTPS/WSS reverse tunnel for `esp32_wake`. Runs on Cloudflare's **Workers Free** plan (`*.workers.dev`) using a SQLite-backed Durable Object — no credit card, no custom domain, and a valid HTTPS certificate for `espwake` out of the box.

## Option 1 — 1-Click Deploy (Khuyên dùng)

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/taducanh1605/espwake/tree/main/tunnel-worker)

1. **Đăng nhập trước (khuyên dùng):** Đăng nhập sẵn tài khoản miễn phí trên [Cloudflare](https://dash.cloudflare.com/login) và [GitHub](https://github.com/login) trước khi bấm Deploy để Cloudflare không hỏi lại bước cấp quyền truy cập bổ sung mà chỉ cần dùng tùy chọn tích sẵn tạo repo cho Worker.
2. **Deploy Worker:** Nhấn nút **Deploy to Cloudflare** (hoặc mở `https://deploy.workers.cloudflare.com/?url=https://github.com/taducanh1605/espwake/tree/main/tunnel-worker`), giữ nguyên tùy chọn tạo repo cho Worker và bấm **Create and Deploy**. Cloudflare sẽ tự clone `tunnel-worker/`, tạo Durable Object binding `TUNNEL` -> `Esp32TunnelRelay` (SQLite) từ `wrangler.toml`, và cấp URL dạng `https://esp32-wake-tunnel.<subdomain>.workers.dev`.
3. **Xem lại URL nếu lỡ đóng trang:** Mở nhanh [Cloudflare Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) (hoặc bấm nút **Find Worker URL on Cloudflare** ngay trên trang Config ESP32) -> chọn `esp32-wake-tunnel` để xem và copy URL.

## Option 2 — CLI (Wrangler)

```bash
cd tunnel-worker
npx wrangler login
npx wrangler deploy
```

## Option 3 — Cloudflare Dashboard thủ công (copy từ trang Config ESP32)

1. Mở trang cấu hình ESP32 trong LAN -> mục **Remote Tunnel (No Port Forwarding)** -> mở **Manual Setup: Copy / Download Worker Code** để lấy sẵn `src/index.mjs` và `wrangler.toml`.
2. Trên [dash.cloudflare.com](https://dash.cloudflare.com/): vào **Workers & Pages → Create → Create Worker**, đặt tên `esp32-wake-tunnel`, bấm **Deploy**, sau đó vào **Edit code**, dán toàn bộ `src/index.mjs` và bấm **Deploy** lại.
3. Rất quan trọng: vào **Settings → Bindings → Add → Durable Object**, đặt Variable name = **`TUNNEL`**, Class = **`Esp32TunnelRelay`**, Worker = **`esp32-wake-tunnel`** (nên dùng Wrangler `npx wrangler deploy` với `wrangler.toml` vì Dashboard UI có thể không tự tạo SQLite migration `new_sqlite_classes = ["Esp32TunnelRelay"]` trên free plan).

## Pair ESP32 with WPS PIN / Ghép nối dạng WPS

1. Copy URL Worker (`https://...workers.dev`) — nếu chưa có sẵn, bấm **Find Worker URL on Cloudflare** ngay trên trang Config ESP32 — rồi dán vào ô **Tunnel Worker URL** (có thể bấm **Paste URL** trên HTTPS; hệ thống tự chuẩn hóa cả link `/_tunnel/pair`).
2. Bấm **Open Pairing Page on Worker** (mở `/_tunnel/pair` trên Worker), bấm **Start WPS Pairing (3 min)** để lấy mã **PIN 6 chữ số**.
3. Nhập PIN vào ESP32 và bấm **Pair & Connect Tunnel**.
4. Sau khi trạng thái báo `Connected`, dán URL Worker vào **ESPWake** — hoạt động ở mọi mạng, không cần mở port router.

## Security Notes
- Public tunnel forwarding is strictly limited to `/status`, `/stt`, `/wake`, `/pw`, `/shutdown`, `/sd`, `/fsd`, `/reset`, `/api/reset`, `/rs`, `/api/identity`, `/api/endpoints`, and `/api/remote`.
- Admin configuration (`/`, `/login`, `/api/config`, `/api/firmware/*`, `/api/tunnel/*`) stays LAN-only and is **never** exposed through the tunnel.
- Once paired, remote `/_tunnel/claim` is locked until unpaired by the ESP32 (`POST /_tunnel/unpair` with the device's 256-bit secret) or an authorized reset.
