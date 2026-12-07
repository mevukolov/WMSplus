// search_login.js — dedicated sign-in for search.html. Same
// signInWithPassword + users-profile-lookup flow as the main app's
// auth.js, just redirects to search.html instead of index.html, and
// never involves ui.js or login.html. Self-contained: its own Supabase
// client, no shared globals.
(function () {
    "use strict";

    const SUPABASE_URL = "https://bgphllmzmlwurfnbagho.supabase.co";
    const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJncGhsbG16bWx3dXJmbmJhZ2hvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjI5NTQwNzIsImV4cCI6MjA3ODUzMDA3Mn0.a1_Wbtpbs9P-_UDqwjGqAIjvwK5WbT_M3B7g5BHtR2Q";
    const supabaseClient = (typeof supabase !== "undefined") ? supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

    const $ = (id) => document.getElementById(id);
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const linkedShk = fragment.get("shk") || "";
    const historyRequestId = fragment.get("wmsHistory") || "";
    const embeddedHistory = window.parent !== window && /^[0-9a-f-]{36}$/i.test(historyRequestId);
    const oppWorkspace = fragment.get("wmsPage") === "opp-workspace";
    const corporateProfile = window.parent !== window && fragment.get("wmsPage") === "corporate-profile";
    const embeddedOpp = window.parent !== window && fragment.get("wmsPage") === "opp";
    const special = fragment.get("wmsSpecial");
    const params = new URLSearchParams(location.search);
    const drawer = params.get("drawer");
    const drawerQuery = ["taskbook", "notifications", "feed", "shift"].includes(drawer) ? "&drawer=" + drawer : "";
    const feedItem = drawer === "feed" ? params.get("feedItem") || "" : "";
    const feedItemQuery = /^[0-9a-f-]{36}$/i.test(feedItem) ? "&feedItem=" + feedItem : "";
    const mode = embeddedHistory ? "?itemHistory=8" : params.get("extensionSearch") === "1" ? "?extensionSearch=1"
        : params.get("extensionHistory") === "1" ? "?extensionHistory=1" : "";
    const verdictShk = params.get("verdictShk") || "";
    const verdictQuery = /^[0-9]{6,32}$/.test(verdictShk) ? "&verdictShk=" + verdictShk + (params.get("inlineVerdict") === "1" ? "&inlineVerdict=1" : "") : "";
    const searchPage = oppWorkspace ? "tasks-wms.html?headerMenu=19" + drawerQuery + feedItemQuery + verdictQuery : embeddedOpp ? "tasks.html?wmsEmbed=opp" : "search.html" + mode + (/^[0-9]{6,32}$/.test(linkedShk)
        ? "#shk=" + linkedShk + (embeddedHistory ? "&wmsHistory=" + historyRequestId : "")
            + (["two", "empty"].includes(special) ? "&wmsSpecial=" + special : "") : "");

    if (embeddedHistory && /^[0-9]{6,32}$/.test(linkedShk)) {
        const corporateOrigin = "https://wms.wbwh.tech";
        window.addEventListener("message", (event) => {
            if (event.origin !== corporateOrigin || event.source !== window.parent) return;
            const request = event.data;
            if (request?.type !== "wmsplus-history-request" || request.requestId !== historyRequestId || request.shk !== linkedShk) return;
            window.parent.postMessage({
                type: "wmsplus-history-response",
                requestId: historyRequestId,
                shk: linkedShk,
                status: "sign_in",
            }, corporateOrigin);
        });
    }

    document.addEventListener("DOMContentLoaded", () => {
        const corporateOrigin = "https://wms.wbwh.tech";
        const report = (type, fields = {}) => window.parent.postMessage({ type, ...fields }, corporateOrigin);
        let sessionCheck = 0;
        async function reportSession() {
            const check = ++sessionCheck;
            const result = (fields) => { if (check === sessionCheck) report("wmsplus-profile-session", fields); };
            const { data: session, error: sessionError } = await supabaseClient.auth.getSession();
            if (sessionError) throw sessionError;
            if (!session?.session) { result(); return; }
            const { data: identity, error } = await supabaseClient.auth.getUser();
            if (error?.status === 401 || error?.status === 403 || (!error && !identity?.user)) { result(); return; }
            if (error) throw error;
            const { data, error: profileError } = await supabaseClient.from("users").select("id,accesses")
                .eq("auth_uid", identity.user.id).maybeSingle();
            if (profileError) throw profileError;
            const roles = Array.isArray(data?.accesses) ? data.accesses : String(data?.accesses || "").split(",").map((role) => role.trim());
            result({
                signedIn: Boolean(data),
                extensionAccess: roles.filter((role) => typeof role === "string" && role.startsWith("wms_ext_")),
                canUseTasks: roles.includes("wms_ext_tasks"),
                canManageAccess: roles.includes("wms_ext_roles"),
            });
        }

        if (oppWorkspace || embeddedOpp) document.querySelector(".search-login-title").textContent = "Задачи ОПП";
        // Already have a live session? Skip straight past the form.
        if (!corporateProfile && localStorage.getItem("user") && supabaseClient) {
            supabaseClient.auth.getSession().then(({ data }) => {
                if (data && data.session) window.location.replace(searchPage);
            });
        }

        const idInput = $("loginId");
        const passInput = $("loginPass");
        const btn = $("loginBtn");
        const errorEl = $("loginError");
        if (!idInput || !passInput || !btn || !errorEl || !supabaseClient) return;
        if (corporateProfile) {
            document.querySelector(".search-login-title").textContent = "Авторизация WMS+";
            let connected = false;
            let retryTimer;
            function refresh(attempt = 0) {
                clearTimeout(retryTimer);
                if (!connected) return;
                void reportSession().catch(() => {
                    if (connected && attempt < 3) retryTimer = setTimeout(() => refresh(attempt + 1), 800 * (attempt + 1));
                });
            }
            window.addEventListener("message", async (event) => {
                if (event.origin !== corporateOrigin || event.source !== window.parent) return;
                const message = event.data;
                if (message?.type === "wmsplus-profile-connect") { connected = true; refresh(); }
                if (message?.type === "wmsplus-product-no-shk-request" && connected
                    && typeof message.requestId === "string" && /^[0-9a-f-]{36}$/i.test(message.requestId)
                    && typeof message.nm === "string" && /^[0-9]{1,16}$/.test(message.nm)
                    && typeof message.brand === "string" && message.brand.length <= 160
                    && typeof message.subject === "string" && message.subject.length <= 160) {
                    try {
                        const { data, error } = await supabaseClient.rpc("wms_extension_no_shk_candidates", {
                            p_nm: message.nm, p_brand: message.brand, p_subject: message.subject,
                        });
                        report("wmsplus-product-no-shk-response", {
                            requestId: message.requestId, rows: error ? null : data,
                        });
                    } catch {
                        report("wmsplus-product-no-shk-response", { requestId: message.requestId, rows: null });
                    }
                }
                if (message?.type === "wmsplus-profile-fill") {
                    if (typeof message.id !== "string" || !/^\d{1,20}$/.test(message.id)) return;
                    idInput.value = message.id;
                    idInput.readOnly = true;
                    passInput.focus();
                }
                if (message?.type === "wmsplus-profile-logout") {
                    connected = false;
                    clearTimeout(retryTimer);
                    sessionCheck++;
                    try {
                        const { error } = await supabaseClient.auth.signOut({ scope: "local" });
                        if (error) throw error;
                        localStorage.removeItem("user");
                        localStorage.removeItem("user_cache");
                        report("wmsplus-profile-logout-result", { ok: true });
                    } catch {
                        report("wmsplus-profile-logout-result", { ok: false });
                    }
                }
            });
            supabaseClient.auth.onAuthStateChange(() => setTimeout(() => refresh(), 0));
        }

        async function doLogin() {
            const id = idInput.value.trim();
            const pass = passInput.value;
            if (!id || !pass) {
                errorEl.textContent = "Введите ID и пароль";
                return;
            }
            btn.disabled = true;
            errorEl.textContent = "";
            try {
                const { data: authData, error: authError } = await supabaseClient.auth.signInWithPassword({
                    email: id + "@wms.internal",
                    password: pass,
                });
                if (authError || !authData || !authData.user) {
                    errorEl.textContent = "Неверный ID или пароль";
                    return;
                }
                const { data, error } = await supabaseClient
                    .from("users")
                    .select("*")
                    .eq("auth_uid", authData.user.id)
                    .maybeSingle();
                if (error || !data) {
                    console.error("Profile lookup error", error);
                    errorEl.textContent = "Не удалось загрузить профиль";
                    return;
                }
                const userObj = {
                    id: data.id,
                    name: data.fio || data.name || "",
                    fio: data.fio || "",
                    accesses: Array.isArray(data.accesses) ? data.accesses : (data.accesses ? [data.accesses] : []),
                };
                localStorage.setItem("user", JSON.stringify(userObj));
                if (corporateProfile) {
                    passInput.value = "";
                    await reportSession();
                } else window.location.replace(searchPage);
            } catch (e) {
                console.error("Login exception", e);
                errorEl.textContent = "Ошибка сервера, попробуйте позже";
            } finally {
                btn.disabled = false;
            }
        }

        btn.addEventListener("click", () => void doLogin());
        [idInput, passInput].forEach((input) => {
            input.addEventListener("keydown", (event) => {
                if (event.key === "Enter") { event.preventDefault(); void doLogin(); }
            });
        });
    });
})();
