// search.js — standalone "Поиск" page. Fully independent of the main
// WMS+ app: its own Supabase client, its own real-session guard, its own
// login page (search_login.html) and its own logout target -- never
// touches ui.js/login.html/index.html. Self-contained like no_shk_zone.js
// / intake_search.js: own $()/escape/date helpers, no shared state.
(function () {
    "use strict";

    const SUPABASE_URL = "https://bgphllmzmlwurfnbagho.supabase.co";
    const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJncGhsbG16bWx3dXJmbmJhZ2hvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjI5NTQwNzIsImV4cCI6MjA3ODUzMDA3Mn0.a1_Wbtpbs9P-_UDqwjGqAIjvwK5WbT_M3B7g5BHtR2Q";
    const supabaseClient = (typeof supabase !== "undefined") ? supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

    function db() {
        return supabaseClient;
    }

    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const fragmentShk = fragment.get("shk") || "";
    const linkedShk = /^[0-9]{6,32}$/.test(fragmentShk) ? fragmentShk : "";
    const historyRequestId = fragment.get("wmsHistory") || "";
    const embeddedHistory = linkedShk && window.parent !== window && /^[0-9a-f-]{36}$/i.test(historyRequestId);
    const params = new URLSearchParams(location.search);
    const extensionSearch = params.get("extensionSearch") === "1";
    const extensionHistory = params.get("extensionHistory") === "1";
    const specialType = ({ two: "Два ШК", empty: "Пустая упаковка" })[fragment.get("wmsSpecial")];
    const linkedSpecial = linkedShk && typeof specialType === "string";
    const linkedFragment = linkedShk ? "#shk=" + linkedShk
        + (embeddedHistory ? "&wmsHistory=" + historyRequestId : "")
        + (linkedSpecial ? "&wmsSpecial=" + fragment.get("wmsSpecial") : "") : "";

    async function checkSearchSession() {
        if (!supabaseClient) return false;
        if (localStorage.getItem("user")) {
            const { data } = await supabaseClient.auth.getSession();
            if (data?.session) {
                if (!extensionSearch) return true;
                const { data: allowed, error } = await supabaseClient.rpc("wms_has_extension_access", { p_access: "wms_ext_search" });
                return !error && allowed === true;
            }
            localStorage.removeItem("user");
        }
        const mode = embeddedHistory ? "?itemHistory=8"
            : extensionSearch ? "?extensionSearch=1" : extensionHistory ? "?extensionHistory=1" : "";
        window.location.replace("search_login.html" + mode + linkedFragment);
        return null;
    }

    const searchSession = checkSearchSession().catch(() => false);

    if (embeddedHistory) {
        const corporateOrigin = "https://wms.wbwh.tech";
        let accepted = false;
        window.addEventListener("message", async (event) => {
            if (accepted || event.origin !== corporateOrigin || event.source !== window.parent) return;
            const request = event.data;
            if (request?.type !== "wmsplus-history-request" || request.requestId !== historyRequestId || request.shk !== linkedShk) return;
            accepted = true;
            const respond = (result) => window.parent.postMessage({
                type: "wmsplus-history-response",
                requestId: historyRequestId,
                shk: linkedShk,
                ...result,
            }, corporateOrigin);
            try {
                const session = await searchSession;
                if (session === null) return;
                if (!session) {
                    respond({ status: "unavailable" });
                    return;
                }
                if (request.note) {
                    const { data: notes, error } = await supabaseClient.rpc("wms_extension_history_notes", {
                        p_shk: linkedShk, p_row_key: request.note.key, p_comment: request.note.text,
                    });
                    respond(error ? { noteError: error.message } : { notes });
                    return;
                }
                if (request.reopen) {
                    if (request.includeVerdict !== true || request.includeTaskStatus !== true) {
                        respond({ reopenError: "Нет доступа к переоткрытию задач из истории." });
                        return;
                    }
                    const { error } = await supabaseClient.rpc("wms_extension_reopen_task", {
                        p_task_id: request.reopen.taskId, p_shk: linkedShk,
                        p_expected_updated_at: request.reopen.updatedAt,
                    });
                    respond(error ? { reopenError: error.message } : { reopened: true });
                    return;
                }
                const [history, task, verdict, rowNotes] = await Promise.allSettled([
                    request.includeHistory === false ? { data: [] } : supabaseClient.rpc("wms_extension_item_history", { p_shk: linkedShk }),
                    request.includeTaskStatus === false ? { data: null } : supabaseClient.rpc("wms_embedded_item_task_status", { p_shk: linkedShk }),
                    request.includeVerdict === true ? supabaseClient.rpc("wms_native_item_verdict_targets", { p_shk: linkedShk }) : { data: [] },
                    request.includeHistory !== false ? supabaseClient.rpc("wms_extension_history_notes", { p_shk: linkedShk }) : { data: [] },
                ]);
                const canAddVerdict = verdict.status === "fulfilled" && !verdict.value.error
                    && Array.isArray(verdict.value.data) && verdict.value.data.length > 0;
                const taskStatus = task.status === "fulfilled" && !task.value.error ? task.value.data : undefined;
                let reopenTargets;
                if (taskStatus === "completed" && request.includeVerdict === true) {
                    const { data } = await supabaseClient.rpc("wms_extension_reopen_targets", { p_shk: linkedShk });
                    reopenTargets = data;
                }
                const { data, error } = history.status === "fulfilled" ? history.value : {};
                if (error || !Array.isArray(data)) {
                    respond({ status: error?.code === "42501" ? "forbidden" : "unavailable", taskStatus, canAddVerdict, reopenTargets });
                    return;
                }
                respond({
                    taskStatus,
                    canAddVerdict,
                    reopenTargets,
                    notes: rowNotes.status === "fulfilled" ? rowNotes.value.data : undefined,
                    events: data.map(({ at, label, actor_id, actor_name, comment, warehouse, incident_type, request_detail, other_shk, media, media2 }) => ({
                        at, label, actor_id, actor_name, comment, warehouse, incident_type, request_detail, other_shk, media, media2,
                    })),
                });
            } catch {
                respond({ status: "unavailable" });
            }
        });
    }

    const $ = (id) => document.getElementById(id);

    function escapeHtmlLocal(value) {
        const div = document.createElement("div");
        div.textContent = value == null ? "" : String(value);
        return div.innerHTML;
    }

    function normalizeText(value) {
        return value == null ? "" : String(value).trim();
    }

    // Wraps the first case-insensitive occurrence of `query` inside `text`
    // in a <mark> -- the "why did this match" highlight asked for across
    // every card type. Escapes the untouched portions too, so this is
    // always safe to drop straight into innerHTML.
    function highlightHtml(text, query) {
        const raw = normalizeText(text);
        if (!raw) return "";
        const q = normalizeText(query);
        if (!q) return escapeHtmlLocal(raw);
        const idx = raw.toLowerCase().indexOf(q.toLowerCase());
        if (idx < 0) return escapeHtmlLocal(raw);
        return escapeHtmlLocal(raw.slice(0, idx))
            + "<mark class='search-hl'>" + escapeHtmlLocal(raw.slice(idx, idx + q.length)) + "</mark>"
            + escapeHtmlLocal(raw.slice(idx + q.length));
    }

    // Same decode as no_shk_zone.js/intake_search.js's own copy -- shows a
    // "без ШК" item's assigned sticker as its plain numeric value.
    const SHK_CHAR_LIST = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const SHK_CHECK_SUM_BITS = 4n + 4n;
    const SHK_VALUE_BITS = 42n;
    function decodeStickerCode(barcode) {
        if (!barcode || barcode.charAt(0) !== "*") return null;
        const body = barcode.slice(1);
        const base = BigInt(SHK_CHAR_LIST.length);
        let result = 0n;
        for (let i = 0; i < body.length; i++) {
            const idx = SHK_CHAR_LIST.indexOf(body.charAt(body.length - 1 - i));
            if (idx < 0) return null;
            result += BigInt(idx) * (base ** BigInt(i));
        }
        const shkVal = (result >> SHK_CHECK_SUM_BITS) & ((1n << SHK_VALUE_BITS) - 1n);
        const remaining = result >> (SHK_CHECK_SUM_BITS + SHK_VALUE_BITS);
        if (remaining !== 0n || shkVal === 0n) return null;
        return shkVal.toString();
    }

    function buildIntakePhotoUrl(path) {
        return "https://bgphllmzmlwurfnbagho.supabase.co/storage/v1/object/public/intake-photos/" + path;
    }

    function formatDateTime(value) {
        if (!value) return "-";
        const d = new Date(value);
        if (Number.isNaN(d.getTime())) return "-";
        return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
    }

    async function showLinkedSpecial() {
        const modal = $("searchSpecialModal");
        const card = $("searchSpecialCard");
        const notice = $("searchSpecialNotice");
        modal.classList.add("active");
        modal.setAttribute("aria-hidden", "false");
        notice.textContent = "Загружаем фиксации…";
        const close = () => {
            modal.classList.remove("active");
            modal.setAttribute("aria-hidden", "true");
            if (window.parent !== window) window.parent.postMessage({ type: "wmsplus-close-special" }, "https://wms.wbwh.tech");
            else {
                window.history.replaceState(null, "", "#shk=" + linkedShk);
                void runSearch();
            }
        };
        modal.addEventListener("click", (event) => { if (event.target === modal) close(); });
        document.addEventListener("keydown", (event) => { if (event.key === "Escape") close(); });
        let rows = [];
        try {
            const { data, error } = await supabaseClient.rpc(
                extensionHistory ? "wms_extension_item_history" : "wms_embedded_item_history", { p_shk: linkedShk }
            );
            if (error) throw error;
            rows = (data || []).filter((row) => row.incident_type === specialType);
            notice.textContent = "";
        } catch {
            notice.textContent = "Не удалось загрузить фиксации.";
        }
        window.WmsSpecialInfo.render(card, {
            title: specialType,
            infos: rows.map((row) => ({
                tag_name: row.incident_type, matched_shk: linkedShk, second_shk: row.other_shk,
                created_at: row.at, wh_id: row.warehouse || row.wh_id, media: row.media, media2: row.media2,
            })),
            formatDateTime,
            onClose: close,
            copyText: async (value) => {
                try { await navigator.clipboard.writeText(value); return true; } catch { return false; }
            },
            onCopyResult: (copied) => { notice.textContent = copied ? "Скопировано." : "Не удалось скопировать."; },
        });
    }

    // ---- state ----

    const state = {
        incidents: new Set(), // subset of the 4 data-incident chip values; empty = no filter (search everywhere)
        filterOpen: false,
        searching: false,
    };

    // ---- RPC calls, one per domain ----

    async function searchNoShk(query, date) {
        const client = db();
        if (!client) return [];
        // Dedicated strict-substring RPC, not the shared
        // wms_intake_submissions_search -- that one now does pg_trgm fuzzy
        // matching (word_similarity >= 0.3, tuned for the existing "Лента
        // без ШК" feature's typo tolerance), which was pulling in
        // unrelated items like "Корм для куриц" for a "куртка" query.
        const { data, error } = await client.rpc("wms_search_no_shk_items", {
            p_query: query || null,
            p_date: date || null,
        });
        if (error) throw error;
        return (data || []).map((row) => ({ __kind: "no_shk", row }));
    }

    async function searchTasks(query, date, tags) {
        const client = db();
        if (!client) return [];
        const { data, error } = await client.rpc("wms_search_tasks", {
            p_query: query || null,
            p_date: date || null,
            p_tags: tags && tags.length ? tags : null,
        });
        if (error) throw error;
        return (data || []).map((row) => ({ __kind: "task", row }));
    }

    function koSearchStatus(row) {
        if (["Отклонено", "Завершено", "Отправлено на снятие", "Требуется перенос"].includes(row.status)) return row.status;
        if (!row.shk) return "Требуется ШК";
        if (Date.parse(row.reopen_after) > Date.now()) return "Отложено";
        return row.reopen_after || row.reopened_at ? "Переоткрыто" : "Не начато";
    }

    async function searchKoRequests(query, date) {
        const client = db();
        if (!client) return [];
        const { data, error } = await client.rpc("wms_search_ko_requests", {
            p_query: query || null,
            p_date: date || null,
        });
        if (error) throw error;
        return (data || []).map((row) => ({
            __kind: "ko",
            row: {
                ...row,
                id: "ko:" + row.id,
                ko_request_id: row.id,
                title: row.shk ? "ШК " + row.shk : "Исполнитель ID " + row.executor_employee_id,
                task_type: "КО",
                task_status: koSearchStatus(row),
                opp_verdict: row.verdict,
            },
        }));
    }

    async function searchTwoShk(query, date, tags) {
        const client = db();
        if (!client) return [];
        // 2shk_rep records take priority over tasks now -- this no longer
        // excludes rows that already have a matching task (see
        // 202609300002); the fixation itself is the source of truth.
        const { data, error } = await client.rpc("wms_search_two_shk", {
            p_query: query || null,
            p_date: date || null,
            p_tags: tags && tags.length ? tags : null,
        });
        if (error) throw error;
        return (data || []).map((row) => ({ __kind: "two_shk", row }));
    }

    // ---- orchestration ----

    function setStatus(message, isError) {
        const el = $("searchStatus");
        if (!el) return;
        el.textContent = message || "";
        el.classList.toggle("is-error", Boolean(isError));
    }

    async function runSearch() {
        if (extensionSearch && !(await searchSession)) {
            setStatus("У этой учётной записи нет доступа к поиску расширения.", true);
            return;
        }
        if (state.searching) return;
        const query = normalizeText($("searchInput").value);
        const date = normalizeText($("filterDate").value) || null;
        if (!query && !date) {
            setStatus("Введите запрос или укажите дату в фильтре.", true);
            return;
        }
        const noFilter = state.incidents.size === 0;
        const wantNoShk = noFilter || state.incidents.has("Без ШК");
        const wantTasks = noFilter || state.incidents.has("Два ШК") || state.incidents.has("Пустая упаковка") || state.incidents.has("Разбор ОПП");
        const wantKo = noFilter || state.incidents.has("Разбор ОПП");
        const wantTwoShk = noFilter || state.incidents.has("Два ШК") || state.incidents.has("Пустая упаковка");
        // "Разбор ОПП" (or no filter at all) means "any task, no tag
        // requirement" -- only pass a real tag constraint when neither of
        // those broadening cases applies.
        const taskTags = (noFilter || state.incidents.has("Разбор ОПП"))
            ? null
            : ["Два ШК", "Пустая упаковка"].filter((tag) => state.incidents.has(tag));
        const twoShkTags = noFilter ? null : ["Два ШК", "Пустая упаковка"].filter((tag) => state.incidents.has(tag));

        state.searching = true;
        $("searchBtn").disabled = true;
        $("searchBtn").textContent = "Ищу…";
        setStatus("");

        // 2shk_rep is queried first and rendered first (its own group
        // comes before "Задачи" in renderResults) -- it's the priority
        // source for "Два ШК"/"Пустая упаковка" now, tasks are secondary.
        const jobs = [];
        if (wantTwoShk) jobs.push(searchTwoShk(query, date, twoShkTags).catch((error) => { console.error("[search] два шк:", error); return []; }));
        if (wantNoShk) jobs.push(searchNoShk(query, date).catch((error) => { console.error("[search] без ШК:", error); return []; }));
        if (wantTasks) jobs.push(searchTasks(query, date, taskTags).catch((error) => { console.error("[search] задачи:", error); return []; }));
        let koUnavailable = false;
        if (wantKo) jobs.push(searchKoRequests(query, date).catch((error) => {
            console.error("[search] КО:", error);
            koUnavailable = true;
            return [];
        }));

        try {
            const results = (await Promise.all(jobs)).flat();
            renderResults(results, query);
            if (koUnavailable) setStatus("Не удалось выполнить поиск заявок КО.", true);
        } finally {
            state.searching = false;
            $("searchBtn").disabled = false;
            $("searchBtn").textContent = "Найти";
        }
    }

    // ---- rendering ----

    function taskStatusPillHtml(row) {
        const status = normalizeText(row.task_status) || "-";
        const tone = ["Завершено", "Отправлено на снятие"].includes(status) ? "tone-green"
            : ["Отложено", "Требуется перенос"].includes(status) ? "tone-yellow"
            : status === "Отклонено" ? "tone-red" : "";
        return "<span class='search-card-pill" + (tone ? " " + tone : "") + "'>" + escapeHtmlLocal(status) + "</span>";
    }

    // "Завершено" alone doesn't say why -- show the actual verdict
    // (Найден/Релиз/Списан, Нет на МХ/Не найден, etc.) alongside it.
    function taskVerdictPillHtml(row) {
        const verdict = normalizeText(row.opp_verdict);
        if (!verdict || verdict === "Не выбран") return "";
        return "<span class='search-card-pill'>" + escapeHtmlLocal(verdict) + "</span>";
    }

    function taskTagPillsHtml(row) {
        const tags = Array.isArray(row.tags) ? row.tags : [];
        return tags.filter(Boolean).map((tag) => {
            const tone = tag === "Два ШК" ? "tone-red" : tag === "Пустая упаковка" ? "tone-yellow" : "";
            return "<span class='search-card-pill" + (tone ? " " + tone : "") + "'>" + escapeHtmlLocal(tag) + "</span>";
        }).join("");
    }

    let noShkRowsById = new Map();

    function noShkCardHtml(row, query) {
        noShkRowsById.set(row.id, row);
        const photo = row.photo_path
            ? "<img class='search-card-photo' data-detail-id='" + escapeHtmlLocal(row.id) + "' src='" + escapeHtmlLocal(buildIntakePhotoUrl(row.photo_path)) + "' loading='lazy' alt=''>"
            : "";
        const sticker = row.sticker_code
            ? "<span class='search-card-pill tone-green'>ШК: " + escapeHtmlLocal(decodeStickerCode(row.sticker_code) || row.sticker_code) + "</span>"
            : "<span class='search-card-pill'>В ревизии</span>";
        const titleHtml = highlightHtml(row.item_text || row.item_type || "Без наименования", query);
        const categoryHtml = row.category ? " · " + highlightHtml(row.category, query) : "";
        // WB's guess for this photo (wb_nm_candidates -> wms_nm_directory)
        // -- only present when the RPC actually joined a directory row, so
        // this is never shown as clutter on a card that matched some other
        // way (own item_text/category/item_type).
        const nmGuessHtml = (row.matched_nm_name || row.matched_nm_brand)
            ? "<div class='search-card-row'>Похоже: " + [row.matched_nm_name, row.matched_nm_brand].filter(Boolean).map((value) => highlightHtml(value, query)).join(" · ") + "</div>"
            : "";
        return "<div class='search-card'>"
            + photo
            + "<div class='search-card-title'>" + titleHtml + categoryHtml + "</div>"
            + "<div class='search-card-sub'>" + escapeHtmlLocal(row.area || "-") + " · " + escapeHtmlLocal(row.full_name || "-") + "</div>"
            + "<div class='search-card-row'><span>" + escapeHtmlLocal(formatDateTime(row.created_at)) + "</span></div>"
            + nmGuessHtml
            + "<div class='search-card-pills'>" + sticker + "</div>"
            + "</div>";
    }

    // Short excerpt of search_text around the query, for a task that
    // matched via joined item names rather than its own title -- shows
    // WHAT matched instead of repeating info already visible elsewhere.
    function extractSnippet(text, query, radius) {
        const t = normalizeText(text);
        const q = normalizeText(query).toLowerCase();
        if (!t || !q) return "";
        const idx = t.toLowerCase().indexOf(q);
        if (idx < 0) return "";
        const start = Math.max(0, idx - radius);
        const end = Math.min(t.length, idx + q.length + radius);
        return (start > 0 ? "…" : "") + t.slice(start, end).trim() + (end < t.length ? "…" : "");
    }

    function taskMatchLineHtml(row, query) {
        const q = normalizeText(query);
        if (row.ko_request_id) {
            return [
                formatDateTime(row.created_at),
                row.shk ? "Исполнитель ID " + row.executor_employee_id : "",
                "Заявитель ID " + row.requester_employee_id,
                q && row.ko_request_id.includes(q.toLowerCase()) ? row.ko_request_id : "",
                row.writeoff_type,
                row.defect_type,
            ].filter(Boolean).map((value) => highlightHtml(value, q)).join(" · ");
        }
        if (!q) return escapeHtmlLocal(row.task_type || "");
        const ident = q.replace(/\s+/g, "");
        if (Array.isArray(row.source_shk_ids) && row.source_shk_ids.includes(ident)) return "ШК <mark class='search-hl'>" + escapeHtmlLocal(ident) + "</mark>";
        if (row.source_tare_id && row.source_tare_id === ident) return "Тара <mark class='search-hl'>" + escapeHtmlLocal(ident) + "</mark>";
        if (row.source_id && row.source_id.toLowerCase().includes(ident.toLowerCase())) return "ID " + highlightHtml(row.source_id, ident);
        if (!normalizeText(row.title).toLowerCase().includes(q.toLowerCase())) {
            const snippet = extractSnippet(row.search_text, q, 18);
            if (snippet) return highlightHtml(snippet, q);
        }
        return escapeHtmlLocal(row.task_type || "");
    }

    // Co-equal ШК pill, used both for a 2shk_rep card's own shk1/shk2 and
    // for a "Два ШК"-tagged task card's embedded pair (special_infos) --
    // same visual language either place this shows up.
    function shkPillHtml(value, ident) {
        const isMatch = ident && value === ident;
        return "<span class='search-card-pill-shk" + (isMatch ? " search-hl" : "") + "'>" + escapeHtmlLocal(value) + "</span>";
    }

    // A task tagged "Два ШК" carries the actual pair in
    // source_payload.special_infos (set once at task creation from
    // 2shk_rep -- see the wms_search_tasks migration's own note). The tag
    // pill alone doesn't say what the second ШК even is.
    function taskTwoShkInfo(row) {
        const infos = Array.isArray(row.special_infos) ? row.special_infos : [];
        return infos.find((info) => info && info.tag_name === "Два ШК") || null;
    }

    let taskRowsById = new Map();

    function taskCardHtml(row, query) {
        taskRowsById.set(row.id, row);
        const twoShkInfo = taskTwoShkInfo(row);
        const ident = normalizeText(query).replace(/\s+/g, "");
        const twoShkRowHtml = twoShkInfo
            ? "<div class='search-card-shk-row'>" + [twoShkInfo.matched_shk, twoShkInfo.second_shk].filter(Boolean).map((value) => shkPillHtml(value, ident)).join("") + "</div>"
            : "";
        return "<div class='search-card search-card-task' data-task-history-id='" + escapeHtmlLocal(row.id) + "'>"
            + "<div class='search-card-title'>" + highlightHtml(row.title || "Задача", query) + "</div>"
            + "<div class='search-card-sub'>" + taskMatchLineHtml(row, query) + "</div>"
            + twoShkRowHtml
            + "<div class='search-card-pills'>" + taskStatusPillHtml(row) + taskVerdictPillHtml(row) + taskTagPillsHtml(row) + "</div>"
            + "</div>";
    }

    function twoShkCardHtml(row, query) {
        const tag = normalizeText(row.event_type).toLowerCase().includes("пуст") ? "Пустая упаковка" : "Два ШК";
        const tone = tag === "Два ШК" ? "tone-red" : "tone-yellow";
        const shk2 = normalizeText(row.shk2);
        const ident = normalizeText(query).replace(/\s+/g, "");
        // Пустая упаковка never has a real second ШК (shk2 comes back as a
        // lone space from 2shk_rep for that event type) -- one pill.
        const shkRowHtml = shk2 ? shkPillHtml(row.shk1, ident) + shkPillHtml(shk2, ident) : shkPillHtml(row.shk1, ident);
        const links = [row.media, row.media2].map(normalizeText).filter(Boolean);
        const linkButtonsHtml = links.length
            ? "<div class='search-card-link-row'>" + links.map((url, i) =>
                "<a class='search-card-link-btn' href='" + escapeHtmlLocal(url) + "' target='_blank' rel='noopener'>" + (links.length > 1 ? "Ссылка " + (i + 1) : "Ссылка") + "</a>"
            ).join("") + "</div>"
            : "";
        return "<div class='search-card search-card-two-shk'>"
            + "<div class='search-card-shk-row'>" + shkRowHtml + "</div>"
            + "<div class='search-card-row'><span>" + escapeHtmlLocal(formatDateTime(row.created_at)) + "</span></div>"
            + linkButtonsHtml
            + "<div class='search-card-pills'><span class='search-card-pill " + tone + "'>" + escapeHtmlLocal(tag) + "</span></div>"
            + "</div>";
    }

    const GROUP_META = {
        two_shk: { title: "Два ШК и Пустая упаковка", render: twoShkCardHtml },
        no_shk: { title: "Товар «Без ШК»", render: noShkCardHtml },
        task: { title: "Разбор ОПП / Задачи", render: taskCardHtml },
        ko: { title: "Разбор ОПП / КО", render: taskCardHtml },
    };
    const GROUP_ORDER = ["two_shk", "no_shk", "task", "ko"];

    function renderResults(hits, query) {
        const wrap = $("searchResults");
        if (!wrap) return;
        noShkRowsById = new Map();
        taskRowsById = new Map();
        if (!hits.length) {
            wrap.innerHTML = "";
            setStatus("Ничего не нашлось.");
            return;
        }
        setStatus(hits.length + (hits.length === 1 ? " результат" : hits.length < 5 ? " результата" : " результатов"));
        const groups = new Map();
        hits.forEach((hit) => {
            if (!groups.has(hit.__kind)) groups.set(hit.__kind, []);
            groups.get(hit.__kind).push(hit.row);
        });
        let cardIndex = 0;
        wrap.innerHTML = GROUP_ORDER.filter((kind) => groups.has(kind)).map((kind) => {
            const meta = GROUP_META[kind];
            const rows = groups.get(kind);
            const cardsHtml = rows.map((row) => {
                const html = meta.render(row, query);
                const delay = Math.min(cardIndex, 14) * 20;
                cardIndex++;
                return html.replace("<div class='search-card", "<div style='animation-delay:" + delay + "ms;' class='search-card");
            }).join("");
            return "<div class='search-results-group'>"
                + "<p class='search-results-group-title'>" + escapeHtmlLocal(meta.title) + " (" + rows.length + ")</p>"
                + "<div class='search-results-grid'>" + cardsHtml + "</div>"
                + "</div>";
        }).join("");
        wrap.querySelectorAll("[data-detail-id]").forEach((el) => {
            el.addEventListener("click", () => openDetail(el.dataset.detailId));
        });
        wrap.querySelectorAll("[data-task-history-id]").forEach((el) => {
            el.addEventListener("click", () => void openTaskHistory(el.dataset.taskHistoryId));
        });
    }

    // ---- full-screen "без ШК" item detail ----

    function detailRowHtml(label, value) {
        const text = normalizeText(value) || "-";
        return "<div class='search-detail-row'><span>" + escapeHtmlLocal(label) + "</span><strong>" + escapeHtmlLocal(text) + "</strong></div>";
    }

    function openDetail(itemId) {
        const row = noShkRowsById.get(itemId);
        if (!row) return;
        const photo = $("searchDetailPhoto");
        photo.src = row.photo_path ? buildIntakePhotoUrl(row.photo_path) : "";
        const sticker = row.sticker_code ? (decodeStickerCode(row.sticker_code) || row.sticker_code) : "Не присвоен";
        $("searchDetailInfo").innerHTML = "<h2 class='search-detail-title'>" + escapeHtmlLocal(row.item_text || row.item_type || "Без наименования") + "</h2>"
            + detailRowHtml("Категория", row.category)
            + detailRowHtml("Тип", row.item_type)
            + detailRowHtml("Участок", row.area)
            + detailRowHtml("Ответственный", row.full_name)
            + detailRowHtml("Дата/время", formatDateTime(row.created_at))
            + detailRowHtml("Стикер", sticker)
            + (row.matched_nm_name || row.matched_nm_brand ? detailRowHtml("Похоже (WB)", [row.matched_nm_name, row.matched_nm_brand].filter(Boolean).join(" · ")) : "");
        $("searchDetailModal").classList.add("active");
        $("searchDetailModal").setAttribute("aria-hidden", "false");
    }

    function closeDetail() {
        $("searchDetailModal").classList.remove("active");
        $("searchDetailModal").setAttribute("aria-hidden", "true");
    }

    // ---- read-only task history (opened from a task card) ----

    // Humanized labels for the event types a search hit is realistically
    // going to have -- not the full set tasks.js's own feed handles (no
    // avatars, no clickable sub-links, no forecast styling): this is a
    // read-only lookup, not the review UI, so a plain chronological list
    // is enough.
    const HISTORY_EVENT_LABELS = {
        task_created: "Создана задача",
        task_completed: "Завершена",
        task_deferred: "Отложена",
        task_reopened: "Переоткрыта",
        task_auto_reopened: "Переоткрыта автоматически",
        task_system_closed: "Закрыто автоматически",
        task_cross_module_touch: "Продолжилось в другом модуле",
        task_no_shk_found: "Найден без ШК",
        task_predicted_writeoff: "Прогнозируемая дата списания",
        task_prespisok_uploaded: "ШК в предсписке",
        task_prespisok_second_line: "Решение предсписка",
        task_last_movement_status: "Статус ШК",
    };

    function historyRowHtml(item) {
        const payload = item.payload && typeof item.payload === "object" ? item.payload : {};
        const actor = normalizeText(item.actor_name) || normalizeText(item.actor_employee_id) || "Система";
        const verdict = normalizeText(payload.verdict) && payload.verdict !== "Не выбран"
            ? payload.verdict
            : (HISTORY_EVENT_LABELS[item.event_type] || item.event_type || "-");
        const commentParts = [];
        if (normalizeText(payload.comment)) commentParts.push(payload.comment);
        if (payload.reopen_after) commentParts.push("до " + formatDateTime(payload.reopen_after));
        if (normalizeText(payload.extra_value)) commentParts.push(payload.extra_value);
        return "<div class='search-history-row'>"
            + "<div class='search-history-row-time'>" + escapeHtmlLocal(formatDateTime(item.created_at)) + "</div>"
            + "<div class='search-history-row-actor'>" + escapeHtmlLocal(actor) + "</div>"
            + "<div class='search-history-row-verdict'>" + escapeHtmlLocal(verdict) + "</div>"
            + (commentParts.length ? "<div class='search-history-row-comment'>" + escapeHtmlLocal(commentParts.join(" · ")) + "</div>" : "")
            + "</div>";
    }

    async function loadKoSearchHistory(client, id) {
        const { data, error } = await client.rpc("wms_ko_review_detail", { p_id: id });
        if (error || !data) return { error: error || new Error("Заявка не найдена.") };
        const history = [{ label: "Заявка создана", at: data.created_at }, ...(data.history || [])];
        if (data.reopen_after && Date.parse(data.reopen_after) <= Date.now()) {
            history.push({ label: "Заявка переоткрыта автоматически", at: data.reopen_after });
        }
        return {
            data: history.map((entry) => ({
                created_at: entry.at,
                actor_employee_id: entry.employee_id,
                payload: {
                    verdict: entry.label,
                    comment: [
                        entry.shk && "ШК " + entry.shk,
                        entry.writeoff_type && "Тип списания: " + entry.writeoff_type,
                        entry.defect_type && "Тип дефекта: " + entry.defect_type,
                        entry.comment,
                        entry.liable_employee_id && "Виновный ID " + entry.liable_employee_id,
                    ].filter(Boolean).join(" · "),
                    reopen_after: entry.reopen_after,
                    extra_value: entry.url,
                },
            })),
        };
    }

    let taskHistoryRequestId = 0;

    async function openTaskHistory(taskId) {
        const requestId = ++taskHistoryRequestId;
        const row = taskRowsById.get(taskId);
        $("searchHistoryTitle").textContent = (row && row.title) || "Задача";
        $("searchHistorySub").textContent = row ? [row.task_type, row.task_status, row.opp_verdict].filter((v) => v && v !== "Не выбран").join(" · ") : "";
        const twoShkInfo = row ? taskTwoShkInfo(row) : null;
        $("searchHistoryTwoShk").innerHTML = twoShkInfo
            ? [twoShkInfo.matched_shk, twoShkInfo.second_shk].filter(Boolean).map((value) => shkPillHtml(value, null)).join("")
            : "";
        $("searchHistoryList").innerHTML = "<p class='search-history-empty'>Загрузка…</p>";
        $("searchHistoryModal").classList.add("active");
        $("searchHistoryModal").setAttribute("aria-hidden", "false");
        const client = db();
        if (!client) return;
        const { data, error } = row?.ko_request_id
            ? await loadKoSearchHistory(client, row.ko_request_id)
            : await client.from("wms_task_history")
                .select("event_type,actor_name,actor_employee_id,payload,created_at")
                .eq("task_id", taskId)
                .order("created_at", { ascending: true });
        if (requestId !== taskHistoryRequestId) return;
        if (error) {
            $("searchHistoryList").innerHTML = "<p class='search-history-empty'>Не удалось загрузить: " + escapeHtmlLocal(error.message) + "</p>";
            return;
        }
        if (!data || !data.length) {
            $("searchHistoryList").innerHTML = "<p class='search-history-empty'>История пуста.</p>";
            return;
        }
        $("searchHistoryList").innerHTML = data.map(historyRowHtml).join("");
    }

    function closeTaskHistory() {
        taskHistoryRequestId++;
        $("searchHistoryModal").classList.remove("active");
        $("searchHistoryModal").setAttribute("aria-hidden", "true");
    }

    // ---- filter panel + chips ----

    function updateFilterUi() {
        $("filterDateClear").classList.toggle("is-visible", Boolean($("filterDate").value));
        document.querySelectorAll("[data-incident]").forEach((btn) => {
            btn.classList.toggle("is-active", state.incidents.has(btn.dataset.incident));
        });
    }

    function toggleFilterPanel(open) {
        state.filterOpen = open;
        $("filterPanel").classList.toggle("is-open", open);
        $("filterToggleBtn").classList.toggle("is-open", open);
    }

    document.addEventListener("DOMContentLoaded", () => {
        const searchBtn = $("searchBtn");
        const searchInput = $("searchInput");
        if (searchBtn) searchBtn.addEventListener("click", () => void runSearch());
        if (searchInput) {
            searchInput.addEventListener("keydown", (event) => {
                if (event.key === "Enter") { event.preventDefault(); void runSearch(); }
            });
            if (linkedShk) searchInput.value = linkedShk;
            else setTimeout(() => searchInput.focus({ preventScroll: true }), 50);
        }
        void searchSession.then((available) => {
            if (available === false) setStatus(extensionSearch ? "У этой учётной записи нет доступа к поиску расширения."
                : "Не удалось проверить вход в WMS+. Откройте поиск в отдельной вкладке.", true);
            if (available && linkedSpecial) void showLinkedSpecial();
            else if (available && linkedShk && !embeddedHistory && searchInput?.value === linkedShk) void runSearch();
        });

        const filterToggleBtn = $("filterToggleBtn");
        if (filterToggleBtn) filterToggleBtn.addEventListener("click", () => toggleFilterPanel(!state.filterOpen));

        const filterDate = $("filterDate");
        if (filterDate) filterDate.addEventListener("change", updateFilterUi);
        const filterDateClear = $("filterDateClear");
        if (filterDateClear) {
            filterDateClear.addEventListener("click", () => {
                filterDate.value = "";
                updateFilterUi();
            });
        }

        document.querySelectorAll("[data-incident]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const value = btn.dataset.incident;
                if (state.incidents.has(value)) state.incidents.delete(value); else state.incidents.add(value);
                updateFilterUi();
            });
        });

        const closeDetailBtn = $("closeSearchDetail");
        if (closeDetailBtn) closeDetailBtn.addEventListener("click", closeDetail);
        const detailModal = $("searchDetailModal");
        if (detailModal) detailModal.addEventListener("click", (event) => { if (event.target === detailModal) closeDetail(); });

        const closeHistoryBtn = $("closeSearchHistory");
        if (closeHistoryBtn) closeHistoryBtn.addEventListener("click", closeTaskHistory);
        const historyModal = $("searchHistoryModal");
        if (historyModal) historyModal.addEventListener("click", (event) => { if (event.target === historyModal) closeTaskHistory(); });

        document.addEventListener("keydown", (event) => {
            if (event.key !== "Escape") return;
            if ($("searchDetailModal").classList.contains("active")) closeDetail();
            else if ($("searchHistoryModal").classList.contains("active")) closeTaskHistory();
        });

        const logoutBtn = $("searchLogoutBtn");
        if (logoutBtn) {
            logoutBtn.addEventListener("click", async () => {
                try { if (supabaseClient) await supabaseClient.auth.signOut(); } catch (_error) { /* redirect regardless */ }
                localStorage.removeItem("user");
                window.location.href = "search_login.html";
            });
        }
    });
})();
