(function installESPWakeTheme(global) {
    const STORAGE_KEY = "njk-theme-mode";
    const VALID_MODES = new Set(["auto", "light", "dark"]);
    const THEME_COLORS = {
        light: "#14231d",
        dark: "#0c1512"
    };
    const listeners = new Set();

    function normalizeMode(value) {
        return typeof value === "string" && VALID_MODES.has(value) ? value : "auto";
    }

    function readPreference() {
        try {
            return normalizeMode(global.localStorage && global.localStorage.getItem(STORAGE_KEY));
        } catch {
            return "auto";
        }
    }

    function writePreference(mode) {
        try {
            if (!global.localStorage) return;
            if (mode === "auto") {
                global.localStorage.removeItem(STORAGE_KEY);
            } else {
                global.localStorage.setItem(STORAGE_KEY, mode);
            }
        } catch {
            // Ignore private-browsing storage errors.
        }
    }

    function prefersDark() {
        try {
            return Boolean(global.matchMedia && global.matchMedia("(prefers-color-scheme: dark)").matches);
        } catch {
            return false;
        }
    }

    function resolveTheme(mode = readPreference()) {
        const normalized = normalizeMode(mode);
        if (normalized === "dark" || normalized === "light") return normalized;
        return prefersDark() ? "dark" : "light";
    }

    function formatToggleLabel(mode, resolved) {
        if (mode === "dark") return "Dark mode";
        if (mode === "light") return "Light mode";
        return resolved === "dark" ? "Theme: Auto (Dark)" : "Theme: Auto (Light)";
    }

    function applyTheme(mode = readPreference(), { notify = true } = {}) {
        const preference = normalizeMode(mode);
        const resolved = resolveTheme(preference);
        const doc = global.document;
        if (doc && doc.documentElement) {
            doc.documentElement.dataset.theme = resolved;
            doc.documentElement.dataset.themePreference = preference;
            doc.documentElement.style.colorScheme = resolved;
        }
        if (doc && typeof doc.querySelector === "function") {
            const meta = doc.querySelector('meta[name="theme-color"]');
            if (meta && typeof meta.setAttribute === "function") {
                meta.setAttribute("content", THEME_COLORS[resolved] || THEME_COLORS.light);
            }
        }
        if (notify) {
            const payload = { preference, resolved };
            for (const listener of listeners) {
                try {
                    listener(payload);
                } catch {
                    // Keep notifying remaining listeners.
                }
            }
        }
        return { preference, resolved };
    }

    function setPreference(mode) {
        const normalized = normalizeMode(mode);
        writePreference(normalized);
        return applyTheme(normalized);
    }

    function cyclePreference() {
        const current = readPreference();
        const next = current === "auto" ? "dark" : current === "dark" ? "light" : "auto";
        return setPreference(next);
    }

    function subscribe(listener) {
        if (typeof listener !== "function") return () => {};
        listeners.add(listener);
        return () => listeners.delete(listener);
    }

    try {
        const media = global.matchMedia && global.matchMedia("(prefers-color-scheme: dark)");
        if (media && typeof media.addEventListener === "function") {
            media.addEventListener("change", () => {
                if (readPreference() === "auto") applyTheme("auto");
            });
        }
    } catch {
        // Ignore environments without matchMedia listener support.
    }

    try {
        if (typeof global.addEventListener === "function") {
            global.addEventListener("storage", event => {
                if (!event || event.key === STORAGE_KEY || event.key === null) {
                    applyTheme(readPreference());
                }
            });
        }
    } catch {
        // Ignore VM environments without storage events.
    }

    applyTheme(readPreference(), { notify: false });

    global.ESPWakeTheme = {
        STORAGE_KEY,
        normalizeMode,
        getPreference: readPreference,
        setPreference,
        cyclePreference,
        resolveTheme,
        formatToggleLabel,
        applyTheme,
        subscribe
    };
})(typeof window !== "undefined" ? window : globalThis);
