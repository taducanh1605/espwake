const ALLOWED_TUNNEL_PATHS = new Map([
  ["/status", new Set(["GET", "POST"])],
  ["/stt", new Set(["GET", "POST"])],
  ["/wake", new Set(["GET", "POST"])],
  ["/pw", new Set(["GET", "POST"])],
  ["/shutdown", new Set(["GET", "POST"])],
  ["/sd", new Set(["GET", "POST"])],
  ["/fsd", new Set(["GET", "POST"])],
  ["/api/endpoints", new Set(["GET", "POST"])],
  ["/api/identity", new Set(["GET"])],
  ["/api/remote", new Set(["POST"])],
]);

const PIN_TTL_MS = 180_000;
const PAIR_START_COOLDOWN_MS = 3000;
const MAX_PIN_ATTEMPTS = 5;
const MAX_REQUEST_BODY_BYTES = 1024;
const CONNECT_GRACE_MS = 5000;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_INFLIGHT_REQUESTS = 4;
const STORAGE_PAIR_KEY = "tunnel_pair_v1";
const STORAGE_PIN_KEY = "tunnel_pin_v1";

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Private-Network": "true",
    "Access-Control-Max-Age": "600",
    "Cache-Control": "no-store",
    ...extra,
  };
}

function htmlSecurityHeaders(extra = {}) {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
    ...extra,
  };
}

function sanitizeContentType(raw) {
  if (typeof raw !== "string") return "text/plain; charset=utf-8";
  const lower = raw.trim().toLowerCase();
  if (lower === "application/json" || lower.startsWith("application/json;")) {
    return "application/json; charset=utf-8";
  }
  return "text/plain; charset=utf-8";
}

async function readBoundedBody(request, maxBytes) {
  const declared = request.headers.get("Content-Length");
  if (declared !== null) {
    const trimmed = declared.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new Error("invalid_content_length");
    }
    if (Number(trimmed) > maxBytes) {
      throw new Error("payload_too_large");
    }
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {}
      throw new Error("payload_too_large");
    }
    chunks.push(value);
  }
  if (chunks.length === 0) return "";
  if (chunks.length === 1) return new TextDecoder().decode(chunks[0]);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomHex(byteCount) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function generateWpsPin() {
  const buf = new Uint32Array(1);
  const limit = 4_000_000_000;
  let val = 0;
  do {
    crypto.getRandomValues(buf);
    val = buf[0];
  } while (val >= limit);
  return String(val % 1_000_000).padStart(6, "0");
}

function escapeHtml(text) {
  return String(text || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function isValidDeviceHostname(name) {
  return typeof name === "string" && /^esp32-wake-[0-9a-f]{12}$/.test(name);
}

function isValidSecret(secret) {
  return typeof secret === "string" && /^[0-9a-f]{64}$/.test(secret);
}

function buildLockedPairPageHtml({ origin }) {
  const safeOrigin = escapeHtml(origin);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>ESP32 Wake Tunnel — Unlock Pairing</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px 16px; background: #edf1ec; color: #17211d; font-family: "Segoe UI", system-ui, sans-serif; line-height: 1.5; }
    .wrap { max-width: 540px; margin: 0 auto; }
    .card { background: #fff; border: 1px solid #d4dbd5; border-radius: 10px; padding: 24px; box-shadow: 0 12px 32px rgba(26,48,37,.09); }
    h1 { margin: 0 0 8px; color: #173d2d; font-size: 1.5rem; }
    .status { padding: 10px 12px; border-radius: 6px; background: #f3f5f2; font-weight: 600; margin: 12px 0 18px; }
    .url-box { display: flex; gap: 8px; align-items: center; background: #fafcf9; border: 1px solid #d4dbd5; border-radius: 6px; padding: 10px 12px; font-family: Consolas, monospace; word-break: break-all; }
    .url-box span { flex: 1; }
    label { display: block; margin: 14px 0 6px; font-weight: 600; }
    input[type="password"] { width: 100%; min-height: 44px; padding: 10px 12px; border: 1px solid #d4dbd5; border-radius: 6px; font: inherit; }
    button { min-height: 44px; padding: 10px 16px; border: 0; border-radius: 6px; background: #173d2d; color: #fff; font: inherit; font-weight: 700; cursor: pointer; margin-top: 10px; }
    button.secondary { background: #f3f5f2; color: #17211d; border: 1px solid #d4dbd5; min-height: 36px; padding: 6px 12px; margin-top: 0; }
    button:disabled { opacity: .6; cursor: not-allowed; }
    .pin-box { margin-top: 16px; padding: 16px; border-radius: 8px; background: #f0f7f3; border: 1px solid #b8d3c4; text-align: center; }
    .pin-digits { font-family: Consolas, monospace; font-size: 2.2rem; font-weight: 800; letter-spacing: .3em; color: #173d2d; margin: 6px 0; }
    .muted { color: #5b6962; font-size: .9rem; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h1>ESP32 Wake Tunnel — Pairing Page Locked</h1>
      <p class="muted"><strong>Recommended Remote Access:</strong> Connect your ESP32 with a 6-digit WPS PIN to wake or control your PC from anywhere — no complicated router settings or port forwarding needed.</p>
      <p class="muted"><strong>Your Tunnel Link (Step 1):</strong></p>
      <div class="url-box">
        <span id="workerUrl">${safeOrigin}</span>
        <button type="button" class="secondary" id="copyUrl">Copy Link</button>
      </div>
      <p style="margin-top:16px;">This pairing page is protected by an extra passphrase (<code>PAIR_ADMIN_TOKEN</code>). Enter it below to get your 6-digit WPS PIN.</p>
      <label for="pairAdminTokenInput">Extra Security Passphrase</label>
      <input id="pairAdminTokenInput" type="password" placeholder="Enter PAIR_ADMIN_TOKEN passphrase" autocomplete="off">
      <button type="button" id="unlockPairBtn">Unlock &amp; Get 6-Digit PIN</button>
      <div class="status" id="unlockStatus" hidden></div>
      <div class="pin-box" id="pinBox" hidden>
        <div class="muted">One-time 6-Digit WPS PIN</div>
        <div class="pin-digits" id="pinDigits"></div>
        <button type="button" class="secondary" id="copyPin">Copy PIN</button>
        <div class="muted" id="pinTimer" style="margin-top:8px;"></div>
      </div>
    </div>
  </div>
  <script>
    async function copyWithFeedback(btn, text, fallbackLabel) {
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = "Copied ✓";
        setTimeout(() => { btn.textContent = fallbackLabel; }, 2000);
      } catch {}
    }
    const copyUrlBtn = document.getElementById("copyUrl");
    copyUrlBtn?.addEventListener("click", () => copyWithFeedback(copyUrlBtn, document.getElementById("workerUrl").textContent, "Copy Link"));
    const unlockBtn = document.getElementById("unlockPairBtn");
    const tokenInput = document.getElementById("pairAdminTokenInput");
    const unlockStatus = document.getElementById("unlockStatus");
    const pinBox = document.getElementById("pinBox");
    const pinDigits = document.getElementById("pinDigits");
    const pinTimer = document.getElementById("pinTimer");
    const copyPinBtn = document.getElementById("copyPin");
    copyPinBtn?.addEventListener("click", () => copyWithFeedback(copyPinBtn, pinDigits.textContent.trim(), "Copy PIN"));
    let timerId;
    function runCountdown(seconds) {
      clearInterval(timerId);
      let left = Math.max(0, Math.floor(seconds));
      const update = () => {
        pinTimer.textContent = left > 0 ? "Expires in " + left + "s" : "PIN expired — click Unlock & Get 6-Digit PIN again.";
        if (left <= 0) clearInterval(timerId);
        left -= 1;
      };
      update();
      timerId = setInterval(update, 1000);
    }
    unlockBtn?.addEventListener("click", async () => {
      const token = (tokenInput?.value || "").trim();
      if (!token) {
        unlockStatus.hidden = false;
        unlockStatus.textContent = "Please enter your passphrase first.";
        return;
      }
      unlockBtn.disabled = true;
      unlockStatus.hidden = false;
      unlockStatus.textContent = "Checking passphrase...";
      try {
        const res = await fetch("/_tunnel/pair/start", {
          method: "POST",
          headers: { "X-Pair-Admin-Token": token },
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 409) {
          unlockStatus.textContent = "This tunnel is already paired and locked.";
          return;
        }
        if (res.status === 401 || res.status === 403) {
          unlockStatus.textContent = "Incorrect passphrase. Check PAIR_ADMIN_TOKEN in Cloudflare → Settings → Variables and Secrets.";
          return;
        }
        if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
        unlockStatus.textContent = "Unlocked! Enter this 6-digit PIN on your ESP32 setup page before the timer ends.";
        pinBox.hidden = false;
        pinDigits.textContent = data.pin;
        runCountdown(data.expires_in);
      } catch (err) {
        unlockStatus.textContent = "Could not start pairing: " + err.message;
      } finally {
        unlockBtn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
}

function buildPairPageHtml({ origin, paired, online, deviceHostname, activePin }) {
  const safeOrigin = escapeHtml(origin);
  const safeHost = escapeHtml(deviceHostname || "");
  const remainingSec = activePin ? Math.max(0, Math.ceil((activePin.expiresAt - Date.now()) / 1000)) : 0;
  const statusText = paired
    ? online
      ? `Paired & Online (${safeHost})`
      : `Paired (${safeHost}) — Waiting for ESP32 connection`
    : "Ready to pair with your ESP32";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>ESP32 Wake Tunnel — WPS Pairing</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px 16px; background: #edf1ec; color: #17211d; font-family: "Segoe UI", system-ui, sans-serif; line-height: 1.5; }
    .wrap { max-width: 540px; margin: 0 auto; }
    .card { background: #fff; border: 1px solid #d4dbd5; border-radius: 10px; padding: 24px; box-shadow: 0 12px 32px rgba(26,48,37,.09); }
    h1 { margin: 0 0 8px; color: #173d2d; font-size: 1.5rem; }
    .tip { padding: 10px 12px; border-radius: 6px; background: #f0f7f3; border: 1px solid #b8d3c4; font-size: .92rem; margin: 10px 0 14px; }
    .status { padding: 10px 12px; border-radius: 6px; background: #f3f5f2; font-weight: 600; margin: 12px 0 18px; }
    .url-box { display: flex; gap: 8px; align-items: center; background: #fafcf9; border: 1px solid #d4dbd5; border-radius: 6px; padding: 10px 12px; font-family: Consolas, monospace; word-break: break-all; }
    .url-box span { flex: 1; }
    button { min-height: 44px; padding: 10px 16px; border: 0; border-radius: 6px; background: #173d2d; color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
    button.secondary { background: #f3f5f2; color: #17211d; border: 1px solid #d4dbd5; min-height: 36px; padding: 6px 12px; }
    button:disabled { opacity: .6; cursor: not-allowed; }
    .pin-box { margin-top: 16px; padding: 16px; border-radius: 8px; background: #f0f7f3; border: 1px solid #b8d3c4; text-align: center; }
    .pin-digits { font-family: Consolas, monospace; font-size: 2.2rem; font-weight: 800; letter-spacing: .3em; color: #173d2d; margin: 6px 0; }
    ol { padding-left: 20px; }
    li { margin-bottom: 8px; }
    .muted { color: #5b6962; font-size: .9rem; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h1>ESP32 Wake Tunnel</h1>
      <div class="tip"><strong>Recommended Remote Access:</strong> Connect your ESP32 with a 6-digit WPS PIN to wake or control your PC from anywhere — no complicated router settings or port forwarding needed.</div>
      <div class="status" id="pairStatus">${statusText}</div>
      <p class="muted"><strong>Your Tunnel Link (Step 1):</strong></p>
      <div class="url-box">
        <span id="workerUrl">${safeOrigin}</span>
        <button type="button" class="secondary" id="copyUrl">Copy Link</button>
      </div>
      ${
        paired
          ? `<p style="margin-top:18px;">This tunnel is already paired to <code>${safeHost}</code> and locked automatically for security so nobody else can pair a different device.</p>
             <p class="muted">To pair a different ESP32 later, open your ESP32 setup page and click <strong>Unpair Tunnel</strong>.</p>`
          : `<ol>
               <li>Click <strong>Copy Link</strong> above and paste it into your ESP32 setup page under <strong>Remote Access (Tunnel)</strong>.</li>
               <li>Click <strong>Get 6-Digit WPS PIN (3 min)</strong> below.</li>
               <li>Enter the 6 digits on your ESP32 setup page (or click <strong>Copy PIN</strong>) and click <strong>Pair &amp; Connect Tunnel</strong>.</li>
             </ol>
             <button type="button" id="startWps">Get 6-Digit WPS PIN (3 min)</button>
             <div class="pin-box" id="pinBox" ${activePin ? "" : "hidden"}>
               <div class="muted">One-time 6-Digit WPS PIN</div>
               <div class="pin-digits" id="pinDigits">${activePin ? escapeHtml(activePin.pin) : ""}</div>
               <button type="button" class="secondary" id="copyPin">Copy PIN</button>
               <div class="muted" id="pinTimer" style="margin-top:8px;">${activePin ? `Expires in ${remainingSec}s` : ""}</div>
             </div>
             <p class="muted" style="margin-top:14px;"><strong>Automatic security:</strong> As soon as your ESP32 finishes pairing, this page locks automatically so nobody else can pair a different device. If the 3-minute timer expires, simply click the button again.</p>`
      }
    </div>
  </div>
  <script>
    async function copyWithFeedback(btn, text, fallbackLabel) {
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = "Copied ✓";
        setTimeout(() => { btn.textContent = fallbackLabel; }, 2000);
      } catch {}
    }
    const copyUrlBtn = document.getElementById("copyUrl");
    copyUrlBtn?.addEventListener("click", () => copyWithFeedback(copyUrlBtn, document.getElementById("workerUrl").textContent, "Copy Link"));
    const startBtn = document.getElementById("startWps");
    const pinBox = document.getElementById("pinBox");
    const pinDigits = document.getElementById("pinDigits");
    const copyPinBtn = document.getElementById("copyPin");
    const pinTimer = document.getElementById("pinTimer");
    copyPinBtn?.addEventListener("click", () => copyWithFeedback(copyPinBtn, pinDigits.textContent.trim(), "Copy PIN"));
    const adminToken = new URLSearchParams(window.location.search).get("admin_token") || "";
    let timerId;
    function runCountdown(seconds) {
      clearInterval(timerId);
      let left = Math.max(0, Math.floor(seconds));
      const update = () => {
        pinTimer.textContent = left > 0 ? "Expires in " + left + "s" : "PIN expired — click Get 6-Digit WPS PIN again.";
        if (left <= 0) clearInterval(timerId);
        left -= 1;
      };
      update();
      timerId = setInterval(update, 1000);
    }
    if (pinBox && !pinBox.hidden && ${remainingSec} > 0) runCountdown(${remainingSec});
    startBtn?.addEventListener("click", async () => {
      startBtn.disabled = true;
      try {
        const headers = adminToken ? { "X-Pair-Admin-Token": adminToken } : {};
        const res = await fetch("/_tunnel/pair/start", { method: "POST", headers });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
        pinBox.hidden = false;
        pinDigits.textContent = data.pin;
        runCountdown(data.expires_in);
      } catch (err) {
        alert("Could not start pairing: " + err.message);
      } finally {
        startBtn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
}

function buildRootStatusHtml({ paired, online, deviceHostname }) {
  const stateLabel = paired
    ? online
      ? `Paired & Online (${escapeHtml(deviceHostname)})`
      : `Paired & Offline (${escapeHtml(deviceHostname)})`
    : "Not paired yet";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>ESP32 Wake Tunnel</title>
  <style>
    body { margin: 0; padding: 32px 16px; background: #edf1ec; color: #17211d; font-family: "Segoe UI", system-ui, sans-serif; line-height: 1.5; }
    .card { max-width: 480px; margin: 0 auto; background: #fff; border: 1px solid #d4dbd5; border-radius: 10px; padding: 24px; }
    h1 { margin: 0 0 12px; color: #173d2d; font-size: 1.4rem; }
    a { color: #126247; font-weight: 700; }
    .muted { color: #5b6962; font-size: .92rem; }
  </style>
</head>
<body>
  <div class="card">
    <h1>ESP32 Wake Tunnel Relay</h1>
    <p>Status: <strong>${stateLabel}</strong></p>
    <p class="muted">Easy Remote Access — works from anywhere without changing your Wi-Fi router settings.</p>
    <p><a href="/_tunnel/pair">Open WPS Pairing &amp; Setup Page</a></p>
  </div>
</body>
</html>`;
}

export class Esp32TunnelRelay {
  constructor(state, env = {}) {
    this.state = state;
    this.env = env;
    this.activeSocket = null;
    this.pendingRequests = new Map();
    this.connectWaiters = new Set();
    this.pairCache = undefined;
    this.pinCache = undefined;
    this.lastPairStartAt = 0;
  }

  checkPairAdminAuth(request, url) {
    const configured = typeof this.env.PAIR_ADMIN_TOKEN === "string" ? this.env.PAIR_ADMIN_TOKEN.trim() : "";
    if (!configured) return true;
    const auth = request.headers.get("Authorization") || "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const headerToken = (request.headers.get("X-Pair-Admin-Token") || "").trim();
    const queryToken = (url.searchParams.get("admin_token") || "").trim();
    const candidate = bearer || headerToken || queryToken;
    return Boolean(candidate) && constantTimeEqual(candidate, configured);
  }

  async getPair() {
    if (this.pairCache === undefined) {
      this.pairCache = (await this.state.storage.get(STORAGE_PAIR_KEY)) || null;
    }
    return this.pairCache;
  }

  async setPair(pair) {
    this.pairCache = pair;
    if (pair) {
      await this.state.storage.put(STORAGE_PAIR_KEY, pair);
    } else {
      await this.state.storage.delete(STORAGE_PAIR_KEY);
    }
  }

  async getActivePin() {
    if (this.pinCache === undefined) {
      this.pinCache = (await this.state.storage.get(STORAGE_PIN_KEY)) || null;
    }
    if (this.pinCache && Date.now() > this.pinCache.expiresAt) {
      this.pinCache = null;
      await this.state.storage.delete(STORAGE_PIN_KEY);
    }
    return this.pinCache;
  }

  async setActivePin(pinRecord) {
    this.pinCache = pinRecord;
    if (pinRecord) {
      await this.state.storage.put(STORAGE_PIN_KEY, pinRecord);
    } else {
      await this.state.storage.delete(STORAGE_PIN_KEY);
    }
  }

  getLiveSocket() {
    if (this.activeSocket) {
      if (this.activeSocket.readyState === undefined || this.activeSocket.readyState === 1) {
        return this.activeSocket;
      }
      this.activeSocket = null;
    }
    if (typeof this.state.getWebSockets === "function") {
      const sockets = this.state.getWebSockets();
      if (sockets && sockets.length > 0) {
        this.activeSocket = sockets[sockets.length - 1];
        return this.activeSocket;
      }
    }
    return null;
  }

  notifyConnected(ws) {
    this.activeSocket = ws;
    for (const waiter of this.connectWaiters) {
      waiter();
    }
    this.connectWaiters.clear();
  }

  rejectPendingForSocket(ws, reason = "ESP32 tunnel disconnected") {
    if (this.activeSocket === ws) {
      this.activeSocket = null;
    }
    for (const [id, entry] of this.pendingRequests.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      this.pendingRequests.delete(id);
    }
  }

  async handleEspMessage(ws, rawData) {
    let msg;
    try {
      const text = typeof rawData === "string" ? rawData : new TextDecoder().decode(rawData);
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;
    if (msg.t === "ping") {
      try {
        ws.send(JSON.stringify({ t: "pong" }));
      } catch {}
      return;
    }
    if (msg.t === "res" && typeof msg.id === "string") {
      const pending = this.pendingRequests.get(msg.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pendingRequests.delete(msg.id);
      pending.resolve(msg);
    }
  }

  async webSocketMessage(ws, message) {
    await this.handleEspMessage(ws, message);
  }

  async webSocketClose(ws) {
    this.rejectPendingForSocket(ws, "ESP32 tunnel closed");
  }

  async webSocketError(ws) {
    this.rejectPendingForSocket(ws, "ESP32 tunnel error");
  }

  async waitForSocket(timeoutMs) {
    const existing = this.getLiveSocket();
    if (existing) return existing;
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.connectWaiters.delete(done);
        resolve(this.getLiveSocket());
      };
      const timer = setTimeout(done, timeoutMs);
      this.connectWaiters.add(done);
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (path === "/_tunnel/status" && method === "GET") {
      const pair = await this.getPair();
      return jsonResponse({
        paired: Boolean(pair),
        online: Boolean(pair && this.getLiveSocket()),
        device_hostname: pair ? pair.deviceHostname : null,
      });
    }

    if (path === "/_tunnel/pair" && method === "GET") {
      if (!this.checkPairAdminAuth(request, url)) {
        return new Response(
          buildLockedPairPageHtml({ origin: url.origin }),
          { status: 401, headers: htmlSecurityHeaders() }
        );
      }
      const pair = await this.getPair();
      const activePin = pair ? null : await this.getActivePin();
      return new Response(
        buildPairPageHtml({
          origin: url.origin,
          paired: Boolean(pair),
          online: Boolean(pair && this.getLiveSocket()),
          deviceHostname: pair?.deviceHostname || "",
          activePin,
        }),
        { status: 200, headers: htmlSecurityHeaders() }
      );
    }

    if (path === "/_tunnel/pair/start" && method === "POST") {
      const secFetchSite = (request.headers.get("Sec-Fetch-Site") || "").toLowerCase();
      if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
        return jsonResponse({ error: "cross_site_forbidden" }, 403);
      }
      const reqOrigin = request.headers.get("Origin");
      if (reqOrigin && reqOrigin !== url.origin) {
        return jsonResponse({ error: "origin_forbidden" }, 403);
      }
      if (!this.checkPairAdminAuth(request, url)) {
        return jsonResponse({ error: "unauthorized" }, 401);
      }
      const pair = await this.getPair();
      if (pair) {
        return jsonResponse({ error: "already_paired" }, 409);
      }
      const now = Date.now();
      const cooldownMs = Number.isFinite(this.env.PAIR_START_COOLDOWN_MS)
        ? this.env.PAIR_START_COOLDOWN_MS
        : PAIR_START_COOLDOWN_MS;
      if (this.lastPairStartAt && now - this.lastPairStartAt < cooldownMs) {
        return jsonResponse({ error: "rate_limited" }, 429);
      }
      this.lastPairStartAt = now;
      const pin = generateWpsPin();
      const expiresAt = now + PIN_TTL_MS;
      await this.setActivePin({ pin, expiresAt, attempts: 0 });
      return jsonResponse({ pin, expires_in: Math.floor(PIN_TTL_MS / 1000) }, 200);
    }

    if (path === "/_tunnel/claim" && method === "POST") {
      const pair = await this.getPair();
      if (pair) {
        return jsonResponse({ error: "already_paired" }, 409);
      }
      const activePin = await this.getActivePin();
      if (!activePin) {
        return jsonResponse({ error: "no_active_pin" }, 403);
      }
      let rawBody;
      try {
        rawBody = await readBoundedBody(request, MAX_REQUEST_BODY_BYTES);
      } catch (err) {
        if (err?.message === "payload_too_large") {
          return jsonResponse({ error: "payload_too_large" }, 413);
        }
        return jsonResponse({ error: "invalid_payload" }, 400);
      }
      let body;
      try {
        body = JSON.parse(rawBody);
      } catch {
        return jsonResponse({ error: "invalid_json" }, 400);
      }
      const pin = String(body?.pin || "");
      const deviceHostname = String(body?.device_hostname || "");
      const secret = String(body?.secret || "");
      if (!/^\d{6}$/.test(pin) || !isValidDeviceHostname(deviceHostname) || !isValidSecret(secret)) {
        return jsonResponse({ error: "invalid_payload" }, 400);
      }
      if (!constantTimeEqual(pin, activePin.pin)) {
        const nextAttempts = (activePin.attempts || 0) + 1;
        if (nextAttempts >= MAX_PIN_ATTEMPTS) {
          await this.setActivePin(null);
          return jsonResponse({ error: "pin_locked" }, 403);
        }
        await this.setActivePin({ ...activePin, attempts: nextAttempts });
        return jsonResponse({ error: "invalid_pin" }, 403);
      }
      const secretHash = await sha256Hex(secret);
      await this.setPair({
        secretHash,
        deviceHostname,
        pairedAt: Date.now(),
      });
      await this.setActivePin(null);
      return jsonResponse({ ok: true, url: url.origin, device_hostname: deviceHostname }, 200);
    }

    if (path === "/_tunnel/unpair" && method === "POST") {
      const pair = await this.getPair();
      if (!pair) {
        return jsonResponse({ error: "not_paired" }, 404);
      }
      const auth = request.headers.get("Authorization") || "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      const providedHash = isValidSecret(token) ? await sha256Hex(token) : "";
      if (!providedHash || !constantTimeEqual(providedHash, pair.secretHash)) {
        return jsonResponse({ error: "unauthorized" }, 401);
      }
      await this.setPair(null);
      await this.setActivePin(null);
      const ws = this.getLiveSocket();
      this.activeSocket = null;
      if (ws) {
        this.rejectPendingForSocket(ws, "Tunnel unpaired");
        try {
          ws.close(1000, "Unpaired");
        } catch {}
      }
      return jsonResponse({ ok: true }, 200);
    }

    if (path === "/_tunnel/esp" && method === "GET") {
      if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
        return jsonResponse({ error: "websocket_required" }, 426);
      }
      const pair = await this.getPair();
      if (!pair) {
        return jsonResponse({ error: "not_paired" }, 401);
      }
      const auth = request.headers.get("Authorization") || "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      const providedHash = isValidSecret(token) ? await sha256Hex(token) : "";
      if (!providedHash || !constantTimeEqual(providedHash, pair.secretHash)) {
        return jsonResponse({ error: "unauthorized" }, 401);
      }
      const previous = this.getLiveSocket();
      const pairWs = this.env.createWebSocketPair ? this.env.createWebSocketPair() : new WebSocketPair();
      const [client, server] = Array.isArray(pairWs) ? pairWs : Object.values(pairWs);

      if (typeof this.state.acceptWebSocket === "function") {
        this.state.acceptWebSocket(server);
      } else if (typeof server.accept === "function") {
        server.accept();
        if (typeof server.addEventListener === "function") {
          server.addEventListener("message", (event) => {
            void this.handleEspMessage(server, event.data);
          });
          server.addEventListener("close", () => {
            this.rejectPendingForSocket(server, "ESP32 tunnel closed");
          });
          server.addEventListener("error", () => {
            this.rejectPendingForSocket(server, "ESP32 tunnel error");
          });
        }
      }

      if (previous && previous !== server) {
        this.rejectPendingForSocket(previous, "Superseded by new ESP32 connection");
        try {
          previous.close(1000, "Replaced");
        } catch {}
      }
      this.notifyConnected(server);

      return new Response(null, { status: 101, webSocket: client });
    }

    if (path === "/" && method === "GET") {
      const pair = await this.getPair();
      return new Response(
        buildRootStatusHtml({
          paired: Boolean(pair),
          online: Boolean(pair && this.getLiveSocket()),
          deviceHostname: pair?.deviceHostname || "",
        }),
        { status: 200, headers: htmlSecurityHeaders() }
      );
    }

    const allowedMethods = ALLOWED_TUNNEL_PATHS.get(path);
    if (!allowedMethods) {
      return jsonResponse({ error: "not_found" }, 404);
    }

    if (method === "OPTIONS") {
      return new Response("OK", {
        status: 200,
        headers: corsHeaders({ "Content-Type": "text/plain" }),
      });
    }

    if (!allowedMethods.has(method)) {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: corsHeaders({ "Content-Type": "text/plain" }),
      });
    }

    let bodyText = "";
    if (method === "POST") {
      try {
        bodyText = await readBoundedBody(request, MAX_REQUEST_BODY_BYTES);
      } catch (err) {
        const isTooLarge = err?.message === "payload_too_large";
        return new Response(isTooLarge ? "Payload Too Large" : "Bad Request", {
          status: isTooLarge ? 413 : 400,
          headers: corsHeaders({ "Content-Type": "text/plain" }),
        });
      }
    }

    const graceMs = Number.isFinite(this.env.CONNECT_GRACE_MS) ? this.env.CONNECT_GRACE_MS : CONNECT_GRACE_MS;
    const reqTimeoutMs = Number.isFinite(this.env.REQUEST_TIMEOUT_MS) ? this.env.REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS;

    if (this.pendingRequests.size >= MAX_INFLIGHT_REQUESTS || this.connectWaiters.size >= MAX_INFLIGHT_REQUESTS) {
      return jsonResponse({ error: "esp32_busy" }, 429, corsHeaders());
    }

    const ws = await this.waitForSocket(graceMs);
    if (!ws) {
      return jsonResponse({ error: "esp32_offline" }, 503, corsHeaders());
    }
    if (this.pendingRequests.size >= MAX_INFLIGHT_REQUESTS) {
      return jsonResponse({ error: "esp32_busy" }, 429, corsHeaders());
    }

    const id = randomHex(4);
    let reply;
    try {
      reply = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pendingRequests.delete(id);
          reject(new Error("esp32_timeout"));
        }, reqTimeoutMs);
        this.pendingRequests.set(id, { resolve, reject, timer });
        try {
          ws.send(JSON.stringify({ t: "req", id, m: method, p: path, b: bodyText }));
        } catch (err) {
          clearTimeout(timer);
          this.pendingRequests.delete(id);
          reject(err);
        }
      });
    } catch (err) {
      const isTimeout = err?.message === "esp32_timeout";
      return jsonResponse(
        { error: isTimeout ? "esp32_timeout" : "esp32_offline" },
        isTimeout ? 504 : 503,
        corsHeaders()
      );
    }

    const status = Number.isInteger(reply.s) && reply.s >= 100 && reply.s <= 599 ? reply.s : 502;
    const contentType = sanitizeContentType(reply.ct);
    const cacheControl = typeof reply.cc === "string" && reply.cc.length ? reply.cc : "no-store";
    const responseBody = typeof reply.b === "string" ? reply.b : "";

    return new Response(responseBody, {
      status,
      headers: corsHeaders({
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": cacheControl,
      }),
    });
  }
}

export default {
  async fetch(request, env) {
    const id = env.TUNNEL.idFromName("default");
    const stub = env.TUNNEL.get(id);
    return stub.fetch(request);
  },
};
