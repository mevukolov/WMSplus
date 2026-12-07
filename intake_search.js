// intake_search.js — "Поиск товара без ШК": a standalone admin search
// across everything ever logged through the public intake form, on any
// area, in any accounting bucket (shift-box items, Шредер, Товар с
// переупаковки, Брак Бытовая химия). Self-contained, same convention as
// no_shk_zone.js: its own db()/escapeHtmlLocal, no shared state with
// tasks.js or no_shk_zone.js. The multi-select filter dropdowns visually
// match tasks.js's review-filter-* components (same CSS classes, same
// FILTER_NONE/empty-Set-means-all convention) but keep fully separate JS
// state, per this file's own self-containment convention.
(function () {
    "use strict";

    const $ = (id) => document.getElementById(id);

    function db() {
        return window.supabaseClient || null;
    }

    // window.MiniUI (ui.js) is a genuine shared global, unlike this file's
    // own small helpers -- still wrapped so a missing MiniUI degrades to a
    // console log instead of throwing, matching tasks.js's own toast().
    function toast(message, type) {
        if (window.MiniUI && typeof window.MiniUI.toast === "function") window.MiniUI.toast(message, { type: type || "info" });
        else console.log(message);
    }

    function escapeHtmlLocal(value) {
        const div = document.createElement("div");
        div.textContent = value == null ? "" : String(value);
        return div.innerHTML;
    }

    // QR scanners emulate a keyboard. The sticker payload contains Latin
    // letters and symbols, so a Russian Windows layout otherwise turns a
    // perfectly valid scan into a different string. Normalize only the
    // scanner text at input/submit time; the stored sticker remains the
    // canonical QR payload.
    function buildRuToEnMap() {
        const ruLow = "ё1234567890-=йцукенгшщзхъ\\фывапролджэячсмитьбю.";
        const enLow = "`1234567890-=qwertyuiop[]\\asdfghjkl;'zxcvbnm,./";
        const ruHigh = "Ё!\"№;%:?*()_+ЙЦУКЕНГШЩЗХЪ/ФЫВАПРОЛДЖЭЯЧСМИТЬБЮ,";
        const enHigh = "~!@#$%^&*()_+QWERTYUIOP{}|ASDFGHJKL:\"ZXCVBNM<>?";
        const map = {};
        for (let i = 0; i < ruLow.length; i += 1) map[ruLow[i]] = enLow[i];
        for (let i = 0; i < ruHigh.length; i += 1) map[ruHigh[i]] = enHigh[i];
        return map;
    }
    const SCANNER_RU_TO_EN = buildRuToEnMap();
    function normalizeStickerScan(value) {
        return String(value || "")
            // Preserve ASCII punctuation in an English scan: a Base64 QR
            // payload legitimately uses + and /, which must never be
            // converted according to the active keyboard layout.
            .split("").map((ch) => /[а-яё]/i.test(ch) ? (SCANNER_RU_TO_EN[ch] || ch) : ch).join("")
            .replace(/[\u200B-\u200D\uFEFF]/g, "")
            .replace(/[＊﹡✱]/g, "*")
            .replace(/[／⁄∕]/g, "/")
            .replace(/[＋]/g, "+")
            .trim();
    }

    function buildIntakePhotoUrl(path) {
        return "https://bgphllmzmlwurfnbagho.supabase.co/storage/v1/object/public/intake-photos/" + path;
    }

    // Reverse of shk_generator.js's encode_shk_light/common_encode: a
    // sticker's scanned QR value is "*" + a base64-like-encoded BigInt
    // packing [checksum(4b)][checksum2(4b)][SHK value(42b)]. Decodes back
    // to the plain numeric value for display; falls back to the raw code
    // on any malformed input rather than hiding it. Checksum validity is
    // NOT re-checked here (matches shk_generator.js's own
    // try_parse(barcode, true) -- it displays the value even when the
    // checksum doesn't validate).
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

    // Mirrors no_shk_zone.js's setZoneModalOpen (fade-out before hiding) --
    // duplicated rather than shared, matching this app's per-file
    // self-containment convention for these small admin modals.
    const modalCloseTokens = {};
    function setModalOpen(id, open) {
        const modal = $(id);
        if (!modal) return;
        if (open) {
            modalCloseTokens[id] = (modalCloseTokens[id] || 0) + 1;
            modal.classList.remove("is-closing");
            modal.classList.add("active");
            modal.setAttribute("aria-hidden", "false");
            return;
        }
        modal.setAttribute("aria-hidden", "true");
        if (!modal.classList.contains("active")) return;
        const token = (modalCloseTokens[id] = (modalCloseTokens[id] || 0) + 1);
        modal.classList.add("is-closing");
        const finish = () => {
            if (modalCloseTokens[id] !== token) return;
            modal.classList.remove("active", "is-closing");
        };
        setTimeout(finish, 220);
    }

    // ---- fixed enums, matching the values used elsewhere for these same columns ----
    const AREA_OPTIONS = ["ХАБ", "Упаковка", "Маркетплейс"];
    const ITEM_TYPE_OPTIONS = ["Мелкий товар", "КГТ", "Шредер"];
    const CATEGORY_OPTIONS = ["Одежда", "Обувь", "Косметика", "Бытовая химия", "Мебель", "Электроника", "Ювелирка", "Для авто", "Для животных", "Посуда", "Еда", "Посылка", "Другое"];
    const FILTER_OPTIONS = { areas: AREA_OPTIONS, itemTypes: ITEM_TYPE_OPTIONS, categories: CATEGORY_OPTIONS };

    const AREA_PILL_CLASS = {
        "ХАБ": "intake-area-pill--hub",
        "Упаковка": "intake-area-pill--pack",
        "Маркетплейс": "intake-area-pill--market",
    };
    function areaPillHtml(area) {
        if (!area) return "";
        return "<span class='intake-area-pill " + (AREA_PILL_CLASS[area] || "") + "'>" + escapeHtmlLocal(area) + "</span>";
    }

    function pad2(n) { return String(n).padStart(2, "0"); }
    function isoDate(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
    function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
    function ruDate(iso) {
        if (!iso) return "";
        const parts = iso.split("-");
        return parts[2] + "." + parts[1] + "." + parts[0];
    }

    // Today's/yesterday's items are still being actively tracked live
    // elsewhere (shift counters, the "Без ШК" zone); this search is for
    // looking back at the recent past, so it defaults to the -7..-2 day
    // window rather than today.
    function defaultDateRange() {
        const today = new Date();
        const from = new Date(today);
        from.setDate(from.getDate() - 7);
        const to = new Date(today);
        to.setDate(to.getDate() - 2);
        return { from: isoDate(from), to: isoDate(to) };
    }

    // ---- multi-select filter state. Set semantics (mirrors tasks.js's
    // review-filter Set convention): empty Set = "all selected"; a Set
    // containing FILTER_NONE = "nothing selected" (matches zero rows). ----
    const FILTER_NONE = "__intake_filter_none__";
    const filters = {
        areas: new Set(),
        itemTypes: new Set(),
        categories: new Set(),
        employeeQuery: "",
        rangeFrom: "",
        rangeTo: "",
        calendarMonth: startOfMonth(new Date()),
        openKey: "",
        unassignedOnly: false,
    };

    function filterSummaryText(key) {
        const selected = filters[key];
        const options = FILTER_OPTIONS[key];
        if (selected.has(FILTER_NONE)) return "Ничего не выбрано";
        if (!selected.size || selected.size >= options.length) return "Выбраны все";
        if (selected.size === 1) return Array.from(selected)[0];
        return "Выбрано: " + selected.size;
    }

    function renderCheckboxOptions(key) {
        const selected = filters[key];
        const options = FILTER_OPTIONS[key];
        const noneChecked = selected.has(FILTER_NONE);
        const allChecked = !noneChecked && (!selected.size || selected.size >= options.length);
        return "<div class='review-filter-options'>"
            + "<label class='review-filter-check'><input type='checkbox' data-intake-filter-all='" + key + "' " + (allChecked ? "checked" : "") + "> Выбрать всё</label>"
            + options.map((value) => "<label class='review-filter-check'><input type='checkbox' data-intake-filter='" + key + "' value='" + escapeHtmlLocal(value) + "' " + (allChecked || selected.has(value) ? "checked" : "") + "> " + escapeHtmlLocal(value) + "</label>").join("")
            + "</div>";
    }

    function renderDropdownBlock(key, title) {
        return "<div class='review-filter-block" + (filters.openKey === key ? " is-open" : "") + "'>"
            + "<span class='review-filter-title'>" + escapeHtmlLocal(title) + "</span>"
            + "<button class='review-filter-trigger' type='button' data-intake-filter-toggle='" + key + "'><span class='review-filter-summary'>" + escapeHtmlLocal(filterSummaryText(key)) + "</span><span class='review-filter-chevron'>⌄</span></button>"
            + "<div class='review-filter-popover'><p class='review-filter-menu-title'>" + escapeHtmlLocal(title) + "</p>" + renderCheckboxOptions(key) + "</div>"
            + "</div>";
    }

    function renderEmployeeBlock() {
        return "<div class='review-filter-block'>"
            + "<span class='review-filter-title'>Сотрудник</span>"
            + "<input id='intakeSearchEmployee' type='text' class='input intake-employee-input' placeholder='ФИО или таб. номер' value='" + escapeHtmlLocal(filters.employeeQuery) + "'>"
            + "</div>";
    }

    function renderCalendarBlock() {
        const month = filters.calendarMonth;
        const label = month.toLocaleString("ru-RU", { month: "long", year: "numeric" });
        const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((d) => "<span class='review-filter-weekday'>" + d + "</span>").join("");
        const first = new Date(month.getFullYear(), month.getMonth(), 1);
        const startOffset = (first.getDay() + 6) % 7;
        const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
        const cells = [];
        for (let i = 0; i < startOffset; i++) cells.push("<span class='review-filter-empty'></span>");
        for (let day = 1; day <= daysInMonth; day++) {
            const iso = isoDate(new Date(month.getFullYear(), month.getMonth(), day));
            let cls = "";
            if (iso === filters.rangeFrom || iso === filters.rangeTo) cls = " is-intake-range-start";
            else if (filters.rangeFrom && filters.rangeTo && iso > filters.rangeFrom && iso < filters.rangeTo) cls = " is-intake-in-range";
            cells.push("<button class='review-filter-day" + cls + "' type='button' data-intake-range-day='" + iso + "'>" + day + "</button>");
        }
        const summary = filters.rangeFrom && filters.rangeTo
            ? ruDate(filters.rangeFrom) + " – " + ruDate(filters.rangeTo)
            : (filters.rangeFrom ? "С " + ruDate(filters.rangeFrom) + "… выберите конец" : "Выберите период");
        return "<div class='review-filter-block review-filter-block--align-right" + (filters.openKey === "date" ? " is-open" : "") + "'>"
            + "<span class='review-filter-title'>Период</span>"
            + "<button class='review-filter-trigger intake-daterange-trigger' type='button' data-intake-filter-toggle='date'><span class='review-filter-summary'>" + escapeHtmlLocal(summary) + "</span><span class='review-filter-chevron'>⌄</span></button>"
            + "<div class='review-filter-popover'>"
            + "<div style='display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;'>"
            + "<button class='btn btn-square' type='button' data-intake-month-nav='-1' style='min-width:28px;min-height:28px;'>‹</button>"
            + "<b style='font-size:13px;text-transform:capitalize;'>" + escapeHtmlLocal(label) + "</b>"
            + "<button class='btn btn-square' type='button' data-intake-month-nav='1' style='min-width:28px;min-height:28px;'>›</button>"
            + "</div>"
            + "<div class='review-filter-calendar'>" + weekdays + cells.join("") + "</div>"
            + "</div>"
            + "</div>";
    }

    // Live preview of the range while picking the end date: highlights
    // every day between the already-picked start and the hovered day, so
    // it's clear what a click there would select. Toggled directly on the
    // existing day buttons (not via renderFilterPanel) so hovering stays
    // instant and never fights the click re-render.
    function clearHoverPreview() {
        document.querySelectorAll(".review-filter-day.is-intake-hover-range, .review-filter-day.is-intake-hover-endpoint")
            .forEach((el) => el.classList.remove("is-intake-hover-range", "is-intake-hover-endpoint"));
    }

    function applyHoverPreview(hoverIso) {
        clearHoverPreview();
        const lo = filters.rangeFrom < hoverIso ? filters.rangeFrom : hoverIso;
        const hi = filters.rangeFrom < hoverIso ? hoverIso : filters.rangeFrom;
        document.querySelectorAll("#intakeSearchFilterPanel [data-intake-range-day]").forEach((el) => {
            const iso = el.getAttribute("data-intake-range-day");
            if (iso === hoverIso && iso !== filters.rangeFrom) el.classList.add("is-intake-hover-endpoint");
            else if (iso > lo && iso < hi) el.classList.add("is-intake-hover-range");
        });
    }

    // Mirrors pure_losses_constructor's posted-mode-toggle-btn: a small
    // square icon button that cycles state on click instead of a checkbox.
    const UNASSIGNED_TOGGLE_META = {
        false: { icon: "○", title: "Оприход: все" },
        true: { icon: "✕", title: "Оприход: без оприхода" },
    };
    function renderUnassignedBlock() {
        const meta = UNASSIGNED_TOGGLE_META[filters.unassignedOnly];
        return "<div class='intake-search-unassigned-block'>"
            + "<span class='review-filter-title'>Оприход</span>"
            + "<button id='intakeSearchUnassignedToggle' type='button' class='btn btn-square" + (filters.unassignedOnly ? " active" : "") + "' title='" + meta.title + "'>" + meta.icon + "</button>"
            + "</div>";
    }

    // Пустая строка по умолчанию -- так виднее сам список результатов, а
    // не вечный ряд фильтров. Не часть filters (которая описывает
    // ПАРАМЕТРЫ поиска) -- это чисто визуальное состояние, не должно
    // сбрасываться resetFiltersToDefault.
    let filterPanelExpanded = false;
    const FILTER_TOGGLE_TITLE = {
        false: "Показать фильтры",
        true: "Скрыть фильтры",
    };
    function applyFilterPanelExpanded() {
        const collapse = $("intakeSearchFilterCollapse");
        const toggleBtn = $("intakeSearchFilterToggle");
        if (collapse) collapse.classList.toggle("is-open", filterPanelExpanded);
        if (toggleBtn) {
            toggleBtn.title = FILTER_TOGGLE_TITLE[filterPanelExpanded];
            toggleBtn.classList.toggle("active", filterPanelExpanded);
        }
    }

    function renderFilterPanel() {
        const panel = $("intakeSearchFilterPanel");
        if (!panel) return;
        const grid = panel.querySelector(".review-filter-panel");
        if (!grid) return;
        grid.innerHTML = renderDropdownBlock("areas", "Участок")
            + renderDropdownBlock("itemTypes", "Тип")
            + renderDropdownBlock("categories", "Категория")
            + renderEmployeeBlock()
            + renderCalendarBlock()
            + renderUnassignedBlock();
    }

    function wireFilterPanelEvents() {
        const panel = $("intakeSearchFilterPanel");
        if (!panel) return;

        panel.addEventListener("click", (e) => {
            const toggleBtn = e.target.closest("[data-intake-filter-toggle]");
            if (toggleBtn) {
                e.stopPropagation();
                const key = toggleBtn.getAttribute("data-intake-filter-toggle");
                filters.openKey = filters.openKey === key ? "" : key;
                renderFilterPanel();
                return;
            }
            const monthNav = e.target.closest("[data-intake-month-nav]");
            if (monthNav) {
                e.stopPropagation();
                const delta = parseInt(monthNav.getAttribute("data-intake-month-nav"), 10);
                const m = filters.calendarMonth;
                filters.calendarMonth = new Date(m.getFullYear(), m.getMonth() + delta, 1);
                renderFilterPanel();
                return;
            }
            const dayBtn = e.target.closest("[data-intake-range-day]");
            if (dayBtn) {
                e.stopPropagation();
                const iso = dayBtn.getAttribute("data-intake-range-day");
                if (!filters.rangeFrom || filters.rangeTo || iso < filters.rangeFrom) {
                    filters.rangeFrom = iso;
                    filters.rangeTo = "";
                    renderFilterPanel();
                } else {
                    filters.rangeTo = iso;
                    filters.openKey = "";
                    renderFilterPanel();
                    void runSearch(true);
                }
                return;
            }
            const unassignedToggle = e.target.closest("#intakeSearchUnassignedToggle");
            if (unassignedToggle) {
                e.stopPropagation();
                filters.unassignedOnly = !filters.unassignedOnly;
                renderFilterPanel();
                void runSearch(true);
                return;
            }
        });

        panel.addEventListener("change", (e) => {
            const allBox = e.target.closest("[data-intake-filter-all]");
            if (allBox) {
                e.stopPropagation();
                const key = allBox.getAttribute("data-intake-filter-all");
                filters[key] = allBox.checked ? new Set() : new Set([FILTER_NONE]);
                renderFilterPanel();
                void runSearch(true);
                return;
            }
            const oneBox = e.target.closest("[data-intake-filter]");
            if (oneBox) {
                e.stopPropagation();
                const key = oneBox.getAttribute("data-intake-filter");
                const options = FILTER_OPTIONS[key];
                const popover = oneBox.closest(".review-filter-popover");
                const checked = Array.from(popover.querySelectorAll("[data-intake-filter='" + key + "']:checked")).map((el) => el.value);
                if (!checked.length) filters[key] = new Set([FILTER_NONE]);
                else if (checked.length >= options.length) filters[key] = new Set();
                else filters[key] = new Set(checked);
                renderFilterPanel();
                void runSearch(true);
            }
        });

        panel.addEventListener("input", (e) => {
            if (e.target && e.target.id === "intakeSearchEmployee") {
                filters.employeeQuery = e.target.value;
            }
        });

        panel.addEventListener("mouseover", (e) => {
            if (filters.openKey !== "date" || !filters.rangeFrom || filters.rangeTo) return;
            const dayEl = e.target.closest("[data-intake-range-day]");
            if (!dayEl) return;
            applyHoverPreview(dayEl.getAttribute("data-intake-range-day"));
        });

        panel.addEventListener("mouseout", (e) => {
            const dayEl = e.target.closest("[data-intake-range-day]");
            if (!dayEl) return;
            const toEl = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest("[data-intake-range-day]") : null;
            if (!toEl) clearHoverPreview();
        });

        document.addEventListener("click", (e) => {
            if (!filters.openKey) return;
            if (panel.contains(e.target)) return;
            filters.openKey = "";
            renderFilterPanel();
        });
    }

    function setToParam(key) {
        const selected = filters[key];
        if (selected.has(FILTER_NONE)) return [];
        if (!selected.size) return null;
        return Array.from(selected);
    }

    function currentFilters() {
        return {
            p_query: $("intakeSearchQuery").value.trim() || null,
            p_areas: setToParam("areas"),
            p_item_types: setToParam("itemTypes"),
            p_categories: setToParam("categories"),
            p_employee_query: filters.employeeQuery.trim() || null,
            p_date_from: filters.rangeFrom || null,
            p_date_to: filters.rangeTo || null,
            p_unassigned_only: filters.unassignedOnly,
        };
    }

    const PAGE_SIZE = 50;
    let offset = 0;
    let lastFilters = null;
    let loading = false;
    let itemsById = new Map();
    let itemAutoId = 0;

    function resultCardHtml(item) {
        const id = "int" + (++itemAutoId);
        itemsById.set(id, item);
        const photo = item.photo_path
            ? "<img class='intake-search-photo' data-intake-photo-id='" + id + "' src='" + escapeHtmlLocal(buildIntakePhotoUrl(item.photo_path)) + "' style='width:100%;border-radius:8px;object-fit:cover;max-height:200px;display:block;' loading='lazy'>"
            : "";
        const isShredder = item.item_type === "Шредер";
        const nameLine = escapeHtmlLocal(isShredder ? "Шредер" : (item.item_text || item.item_type || "Без наименования"));
        const categoryLine = item.category
            ? "<div style='font-style:italic;color:#64748b;font-size:12px;'>" + escapeHtmlLocal(item.category) + "</div>"
            : "";
        // "Короб смены" is the default bucket (not worth calling out);
        // "Товар с переупаковки" just restates the area, already shown as
        // the pill above; "Шредер" the bucket restates item_type, already
        // shown in black below -- suppress all three, keep genuine extras.
        const showBucket = item.no_shk_bucket
            && item.no_shk_bucket !== "Короб смены"
            && item.no_shk_bucket !== "Товар с переупаковки"
            && item.no_shk_bucket !== "Шредер";
        const bucketLine = showBucket
            ? "<div style='font-size:12px;color:#dc2626;font-weight:700;'>" + escapeHtmlLocal(item.no_shk_bucket) + "</div>"
            : "";
        const when = new Date(item.created_at).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
        const stickerLine = item.sticker_code
            ? "<div style='font-size:12px;color:#64748b;'>Присвоенный ШК: " + escapeHtmlLocal(decodeStickerCode(item.sticker_code) || item.sticker_code) + "</div>"
            : "";
        return "<div class='intake-search-card" + (item.sticker_code ? " has-shk" : "") + "' data-intake-card-id='" + id + "'>"
            + photo
            + "<div style='margin-top:8px;'>"
            + areaPillHtml(item.area)
            + "<div style='font-weight:900;font-size:14px;margin-top:4px;'>" + nameLine + "</div>"
            + categoryLine
            + bucketLine
            + "<div style='font-size:12px;color:#64748b;margin-top:2px;'>" + escapeHtmlLocal(item.item_type || "") + " · " + when + "</div>"
            + stickerLine
            + "</div>"
            + "</div>";
    }

    let currentLightboxId = null;

    function openPhotoLightbox(item, id, isBoxMode) {
        const img = $("intakeSearchPhotoImg");
        const infoContent = $("intakeSearchPhotoInfoContent");
        if (!img || !infoContent) return;
        currentLightboxId = id || null;
        const when = new Date(item.created_at).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
        const isShredder = item.item_type === "Шредер";
        const nameLine = escapeHtmlLocal(isShredder ? "Шредер" : (item.item_text || item.item_type || "Без наименования"));
        const stickerLine = item.sticker_code
            ? "<div class='row'><b>Присвоенный ШК:</b> " + escapeHtmlLocal(decodeStickerCode(item.sticker_code) || item.sticker_code) + "</div>"
            : "";
        const bucketLine = item.no_shk_bucket && item.no_shk_bucket !== "Короб смены"
            ? "<div class='row'><b>Учёт:</b> " + escapeHtmlLocal(item.no_shk_bucket) + "</div>"
            : "";
        // wb_nm_info (wms_intake_submissions_search, see 202609300010)
        // pairs each candidate nm with its name/brand from wms_nm_directory
        // when already resolved -- falls back to a bare nm chip (as
        // before) for candidates the directory hasn't caught up to yet, or
        // when item came from a snapshot that never carried wb_nm_info
        // (e.g. noShkSubmissionFromSnapshot in tasks.js).
        const nmList = Array.isArray(item.wb_nm_candidates) ? item.wb_nm_candidates : [];
        const nmInfoList = Array.isArray(item.wb_nm_info) && item.wb_nm_info.length
            ? item.wb_nm_info
            : nmList.map((nm) => ({ nm, name: null, brand: null }));
        const nmLine = nmInfoList.length
            ? "<div class='intake-nm-block'>"
                + "<span class='intake-nm-title'>Вероятные номенклатуры</span>"
                + "<div class='intake-nm-chips'>" + nmInfoList.map((info) => {
                    const hint = [info.name, info.brand].filter(Boolean).join(" · ");
                    return "<a class='intake-nm-chip' href='https://www.wildberries.ru/catalog/" + escapeHtmlLocal(info.nm) + "/detail.aspx' target='_blank' rel='noopener'" + (hint ? " title='" + escapeHtmlLocal(hint) + "'" : "") + ">" + escapeHtmlLocal(String(info.nm)) + "</a>";
                }).join("") + "</div>"
                + "</div>"
            : (item.wb_nm_checked_at ? "" : "<div class='intake-nm-pending'>Вероятные номенклатуры: проверяется…</div>");
        // Candidates repeat heavily (many nm's of the same/near-identical
        // product) -- a raw list of their names/brands is mostly noise.
        // Brands: dedup whole values. Names: dedup at word level instead
        // of whole-string -- near-duplicate names ("Оливковое масло extra
        // virgin 500мл" x10 with different nm's) collapse into one set of
        // words, giving an at-a-glance sense of what the candidates are
        // about without repeating the same phrase ten times.
        function dedupChipsHtml(values) {
            const seen = new Set();
            const ordered = [];
            values.forEach((raw) => {
                const value = String(raw || "").trim();
                if (!value) return;
                const key = value.toLowerCase();
                if (seen.has(key)) return;
                seen.add(key);
                ordered.push(value);
            });
            return ordered.map((value) => "<span class='intake-nm-chip is-static'>" + escapeHtmlLocal(value) + "</span>").join("");
        }
        const brandsHtml = dedupChipsHtml(nmInfoList.map((info) => info.brand).filter((brand) => String(brand || "").trim().toLowerCase() !== "нет бренда"));
        const brandsLine = brandsHtml
            ? "<div class='intake-nm-block'><span class='intake-nm-title'>Бренды</span><div class='intake-nm-chips'>" + brandsHtml + "</div></div>"
            : "";
        const nameWords = nmInfoList
            .flatMap((info) => String(info.name || "").split(/\s+/))
            .map((word) => word.replace(/^[^\wа-яёЁ]+|[^\wа-яёЁ]+$/giu, ""))
            .filter(Boolean);
        const nameWordsHtml = dedupChipsHtml(nameWords);
        const nameWordsLine = nameWordsHtml
            ? "<div class='intake-nm-block'><span class='intake-nm-title'>Вероятные наименования</span><div class='intake-nm-chips'>" + nameWordsHtml + "</div></div>"
            : "";
        const employeeLine = "<div class='row'><b>Сотрудник:</b> " + escapeHtmlLocal(item.full_name || "-")
            + (item.employee_id ? " (№" + escapeHtmlLocal(String(item.employee_id)) + ")" : "") + "</div>";
        img.hidden = !item.photo_path;
        if (item.photo_path) img.src = buildIntakePhotoUrl(item.photo_path);
        else img.removeAttribute("src");
        infoContent.innerHTML = areaPillHtml(item.area)
            + "<div class='name'>" + nameLine + "</div>"
            + (item.category ? "<div class='category'>" + escapeHtmlLocal(item.category) + "</div>" : "")
            + bucketLine
            + nmLine
            + brandsLine
            + nameWordsLine
            + employeeLine
            + "<div class='row'><b>Тип:</b> " + escapeHtmlLocal(item.item_type || "-") + "</div>"
            + "<div class='row'><b>Когда:</b> " + when + "</div>"
            + stickerLine;
        renderAssignRow(item);
        const card = document.querySelector("#intakeSearchPhotoModal .intake-photo-modal-card");
        const panel = $("intakeMatchPanel");
        if (card) card.classList.toggle("has-match-panel", Boolean(isBoxMode));
        if (panel) panel.style.display = isBoxMode ? "" : "none";
        if (isBoxMode) void openNoShkMatchPanel(item);
        setModalOpen("intakeSearchPhotoModal", true);
    }

    let noShkMatchPanelToken = 0;

    // Длинный статус ("SGR – Сортировка переупакованного на ПВЗ товара")
    // не влезает в тайл -- тот же приём, что latinStatusCode в tasks.js
    // (другой файл/замыкание, поэтому своя маленькая копия): берём первый
    // 3-буквенный латинский код в начале строки.
    function shortStatusCode(value) {
        const match = String(value || "").toUpperCase().match(/[A-Z]{3}/);
        return match ? match[0] : (value ? String(value) : "-");
    }

    function noShkMatchCardHtml(kind, id, photoUrl, title, subLines, highlight) {
        const photo = photoUrl
            ? "<img class='intake-match-card-photo' src='" + escapeHtmlLocal(photoUrl) + "' loading='lazy' alt=''>"
            : "<div class='intake-match-card-photo'></div>";
        const subHtml = (subLines || []).filter(Boolean).map((line) => "<div class='intake-match-card-sub'>" + escapeHtmlLocal(line) + "</div>").join("");
        return "<article class='intake-match-card" + (highlight ? " is-nm-match" : "") + "' data-match-kind='" + kind + "' data-match-id='" + escapeHtmlLocal(String(id)) + "'>"
            + photo
            + "<div class='intake-match-card-main'>"
            + "<div class='intake-match-card-title'>" + escapeHtmlLocal(title || "Без наименования") + "</div>"
            + (subHtml || "<div class='intake-match-card-sub'>-</div>")
            + "</div>"
            + "<button type='button' class='btn btn-rect intake-match-card-found-btn' data-match-found='" + kind + ":" + escapeHtmlLocal(String(id)) + "'>Опознать</button>"
            + "</article>";
    }

    // Оператор уже сам подписал товар при приёмке (item.item_text) -- это
    // куда надёжнее для автоподбора, чем надеяться, что хотя бы один из
    // WB-фотокандидатов (wb_nm_candidates) окажется тем самым нужным и
    // будет иметь нормальную запись в справочнике: если никто из них не
    // про этот конкретный товар, автоподбор находил пусто даже когда
    // искомое слово буквально написано в названии. Подставляем ту же
    // подпись в строку поиска и ищем по ней сразу, как если бы оператор
    // сам её ввёл.
    function formatShortDate(value) {
        if (!value) return "-";
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return "-";
        return date.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
    }

    async function openNoShkMatchPanel(item) {
        const input = $("intakeMatchQueryInput");
        const btn = $("intakeMatchQueryBtn");
        if (input) input.value = item.item_text || "";
        if (btn) {
            const fresh = btn.cloneNode(true);
            btn.replaceWith(fresh);
        }
        $("intakeMatchQueryBtn").addEventListener("click", () => { void runNoShkMatchSearch(item); });
        if (input) {
            const freshInput = input.cloneNode(true);
            input.replaceWith(freshInput);
            freshInput.addEventListener("keydown", (event) => {
                if (event.key === "Enter") { event.preventDefault(); void runNoShkMatchSearch(item); }
            });
        }
        await runNoShkMatchSearch(item);
    }

    async function runNoShkMatchSearch(item) {
        const token = ++noShkMatchPanelToken;
        const status = $("intakeMatchStatus");
        const tasksList = $("intakeMatchTasksList");
        const pureList = $("intakeMatchPureList");
        if (!tasksList || !pureList) return;
        const query = ($("intakeMatchQueryInput") && $("intakeMatchQueryInput").value || "").trim();
        if (status) status.textContent = "Ищу...";
        tasksList.innerHTML = "<div class='intake-match-empty'>Ищу...</div>";
        pureList.innerHTML = "<div class='intake-match-empty'>Ищу...</div>";
        const client = db();
        if (!client) return;
        const [taskResult, pureResult] = await Promise.all([
            client.rpc("wms_no_shk_item_task_matches", { p_submission_id: item.id, p_query: query || null }),
            window.__searchNoShkPureRows ? window.__searchNoShkPureRows(query || null, item) : Promise.resolve({ rows: [] }),
        ]);
        if (token !== noShkMatchPanelToken) return;
        if (status) status.textContent = "";
        // Кандидаты WB по фото (wb_nm_candidates) -- если результат поиска
        // попадает именно в этот набор, это не просто текстовое сходство, а
        // прямое совпадение по номенклатуре. Такие строки поднимаются
        // наверх и подсвечиваются жёлтым.
        const candidateNmSet = new Set((Array.isArray(item.wb_nm_candidates) ? item.wb_nm_candidates : []).map((nm) => String(nm || "").trim()).filter(Boolean));
        const taskRowsRaw = taskResult && !taskResult.error && Array.isArray(taskResult.data) ? taskResult.data : [];
        const taskRows = taskRowsRaw
            .map((row, index) => ({ row, index, isNmMatch: candidateNmSet.has(String(row.task_nm || "").trim()) }))
            .sort((a, b) => (a.isNmMatch === b.isNmMatch ? a.index - b.index : (a.isNmMatch ? -1 : 1)))
            .map((entry) => entry.row);
        tasksList.innerHTML = taskRows.length
            ? taskRows.map((row) => noShkMatchCardHtml(
                "task", row.task_id, "", row.match_name || row.title || "Без наименования",
                ["ШК " + (row.shk || "-") + " · " + formatShortDate(row.movement), "Статус: " + shortStatusCode(row.status)],
                candidateNmSet.has(String(row.task_nm || "").trim())
            )).join("")
            : "<div class='intake-match-empty'>Совпадений не найдено.</div>";
        tasksList.dataset.rows = JSON.stringify(taskRows);
        const pureRowsRaw = (pureResult && pureResult.rows) || [];
        const pureRows = pureRowsRaw
            .map((row, index) => ({ row, index, isNmMatch: candidateNmSet.has(String(row.__nm || "").trim()) }))
            .sort((a, b) => (a.isNmMatch === b.isNmMatch ? a.index - b.index : (a.isNmMatch ? -1 : 1)))
            .map((entry) => entry.row);
        pureList.innerHTML = pureRows.length
            ? pureRows.map((row, index) => noShkMatchCardHtml(
                "pure", index, "", row.__name || "Без наименования",
                ["ШК " + (row.__shk || "-") + " · " + formatShortDate(row.__date), "Статус до списания: " + shortStatusCode(row.__status)],
                candidateNmSet.has(String(row.__nm || "").trim())
            )).join("")
            : "<div class='intake-match-empty'>Совпадений не найдено.</div>";
        pureList.dataset.rows = JSON.stringify(pureRows);
        bindNoShkMatchFoundButtons(item, taskRows, pureRows);
    }

    function bindNoShkMatchFoundButtons(item, taskRows, pureRows) {
        document.querySelectorAll("[data-match-found]").forEach((button) => {
            button.addEventListener("click", () => {
                const [kind, idRaw] = button.dataset.matchFound.split(":");
                if (kind === "task") {
                    const row = taskRows.find((candidate) => String(candidate.task_id) === idRaw);
                    if (row) void confirmNoShkTaskMatch(item, row);
                } else {
                    const row = pureRows[Number(idRaw)];
                    if (row) void confirmNoShkPureMatch(item, row);
                }
            });
        });
    }

    async function confirmNoShkTaskMatch(item, taskRow) {
        if (!window.__resolveNoShkBoxItemTaskMatch) return;
        const result = await window.__resolveNoShkBoxItemTaskMatch(item, taskRow.task_id, taskRow.task_nm);
        if (!result || !result.ok) return;
        item.matched_task_id = taskRow.task_id;
        item.matched_shk = result.shk || "";
        if (window.__onNoShkItemAssigned) window.__onNoShkItemAssigned(item);
        setModalOpen("intakeSearchPhotoModal", false);
    }

    async function confirmNoShkPureMatch(item, pureRow) {
        if (!window.__resolveNoShkBoxItemPureMatch) return;
        const result = await window.__resolveNoShkBoxItemPureMatch(item, pureRow);
        if (!result || !result.ok) return;
        const actor = currentAdminActor();
        const client = db();
        if (client) {
            await client.rpc("wms_intake_mark_matched_pure_loss", {
                p_submission_id: item.id,
                p_pure_loss_id: result.pureLossId || "",
                p_shk: result.shk || "",
                p_actor_id: actor.id || null,
                p_actor_name: actor.name || null,
            });
        }
        item.matched_pure_loss_id = result.pureLossId || "";
        item.matched_shk = result.shk || "";
        if (window.__onNoShkItemAssigned) window.__onNoShkItemAssigned(item);
        setModalOpen("intakeSearchPhotoModal", false);
    }

    // The one deliberate crack in this file's self-containment: tasks.js's
    // task-history "Найден без ШК" row needs to reopen this exact lightbox
    // for a specific submission it already has a snapshot of (no query
    // needed -- see refreshTaskNoShkMatches's `snapshot` field). Mirrors the
    // existing #openIntakeSearch DOM-click convention already used for
    // cross-file wiring in this app, just as a plain function instead.
    window.__openIntakeSubmissionCard = function (item, isBoxMode) {
        if (!item) return;
        const id = "ext" + (++itemAutoId);
        itemsById.set(id, item);
        openPhotoLightbox(item, id, Boolean(isBoxMode));
    };

    // ---- retroactive sticker assignment: equivalent to scanning a
    // sticker in the intake form itself, just from the admin side. ----
    function currentAdminActor() {
        try {
            const user = JSON.parse(localStorage.getItem("user") || "{}");
            return { id: user.id != null ? String(user.id) : "", name: user.fio || user.name || "" };
        } catch (e) {
            return { id: "", name: "" };
        }
    }

    function renderAssignRow(item) {
        const btn = $("intakeAssignShkBtn");
        const form = $("intakeAssignShkForm");
        const input = $("intakeAssignShkInput");
        const preview = $("intakeAssignShkPreview");
        const msg = $("intakeAssignShkMsg");
        if (!btn || !form) return;
        btn.style.display = "";
        form.style.display = "none";
        if (input) input.value = "";
        if (preview) { preview.textContent = ""; preview.className = "intake-assign-preview"; }
        if (msg) { msg.textContent = ""; msg.className = "intake-assign-msg"; }
        btn.classList.remove("is-assigned", "is-matched");
        if (item.matched_task_id) {
            const shk = item.matched_shk || "-";
            btn.disabled = false;
            btn.classList.add("is-matched");
            btn.textContent = "ШК опознан: " + shk;
            if (item.matched_shk) btn.setAttribute("data-copy-value", item.matched_shk);
            else btn.removeAttribute("data-copy-value");
        } else if (item.sticker_code) {
            const decoded = decodeStickerCode(item.sticker_code) || item.sticker_code;
            btn.disabled = false;
            btn.classList.add("is-assigned");
            btn.textContent = "ШК присвоен: " + decoded;
            btn.setAttribute("data-copy-value", decoded);
        } else {
            btn.disabled = false;
            btn.textContent = "Присвоить ШК";
            btn.removeAttribute("data-copy-value");
        }
    }

    function updatePreview() {
        const input = $("intakeAssignShkInput");
        const preview = $("intakeAssignShkPreview");
        if (!input || !preview) return;
        const value = normalizeStickerScan(input.value);
        if (!value) {
            preview.textContent = "";
            preview.className = "intake-assign-preview";
            return;
        }
        if (value.charAt(0) !== "*") {
            preview.textContent = "Стикер должен начинаться с «*»";
            preview.className = "intake-assign-preview is-invalid";
            return;
        }
        const decoded = decodeStickerCode(value);
        if (!decoded) {
            preview.textContent = "Не удалось расшифровать стикер";
            preview.className = "intake-assign-preview is-invalid";
            return;
        }
        preview.textContent = "Значение: " + decoded;
        preview.className = "intake-assign-preview";
    }

    async function confirmAssignSticker() {
        const id = currentLightboxId;
        const item = id ? itemsById.get(id) : null;
        const input = $("intakeAssignShkInput");
        const msg = $("intakeAssignShkMsg");
        if (!item || !input || !msg) return;
        const value = normalizeStickerScan(input.value);
        input.value = value;
        if (value.charAt(0) !== "*" || !decodeStickerCode(value)) {
            msg.textContent = "Проверьте значение стикера.";
            msg.className = "intake-assign-msg is-error";
            return;
        }
        const client = db();
        if (!client) return;
        msg.textContent = "Сохранение…";
        msg.className = "intake-assign-msg";
        const { data, error } = await client.rpc("wms_intake_assign_sticker", {
            p_submission_id: item.id,
            p_sticker_code: value,
        });
        if (error || !data || !data.length) {
            msg.textContent = error ? "Не удалось присвоить: " + error.message : "ШК уже присвоен другим стикером.";
            msg.className = "intake-assign-msg is-error";
            return;
        }
        item.sticker_code = data[0].sticker_code;
        if (window.__onNoShkItemAssigned) { try { window.__onNoShkItemAssigned(item); } catch (_e) { /* no_shk_zone.js's own concern */ } }
        const actor = currentAdminActor();
        await client.from("wms_no_shk_sticker_events").insert({
            intake_submission_id: item.id,
            sticker_code: item.sticker_code,
            source: "admin",
            actor_employee_id: actor.id || null,
            actor_name: actor.name || null,
            payload: { note: "Присвоен стикер к товару «Без ШК»" },
        });
        const cardEl = document.querySelector("[data-intake-card-id='" + id + "']");
        if (cardEl) cardEl.outerHTML = resultCardHtml(item);
        openPhotoLightbox(item, id);
    }

    async function runSearch(reset) {
        if (loading) return;
        const wrap = $("intakeSearchResultsWrap");
        const status = $("intakeSearchStatus");
        const moreBtn = $("intakeSearchMoreBtn");
        if (!wrap || !status || !moreBtn) return;
        const client = db();
        if (!client) return;
        if (reset) {
            offset = 0;
            lastFilters = currentFilters();
            wrap.innerHTML = "";
            itemsById = new Map();
            itemAutoId = 0;
        }
        loading = true;
        status.textContent = "Загрузка…";
        status.style.color = "";
        const { data, error } = await client.rpc(
            "wms_intake_submissions_search",
            Object.assign({}, lastFilters, { p_limit: PAGE_SIZE, p_offset: offset })
        );
        loading = false;
        if (error) {
            status.textContent = "Не удалось загрузить: " + error.message;
            status.style.color = "#dc2626";
            moreBtn.style.display = "none";
            return;
        }
        const rows = data || [];
        if (reset && !rows.length) {
            wrap.innerHTML = "<p style='color:#94a3b8;'>Ничего не найдено.</p>";
        } else if (rows.length) {
            let grid = wrap.querySelector("[data-intake-search-grid]");
            if (!grid) {
                grid = document.createElement("div");
                grid.setAttribute("data-intake-search-grid", "");
                grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;";
                wrap.appendChild(grid);
            }
            grid.insertAdjacentHTML("beforeend", rows.map(resultCardHtml).join(""));
        }
        offset += rows.length;
        status.textContent = rows.length || !reset ? "" : "Ничего не найдено.";
        moreBtn.style.display = rows.length === PAGE_SIZE ? "" : "none";
    }

    function resetFiltersToDefault() {
        $("intakeSearchQuery").value = "";
        filters.areas = new Set();
        filters.itemTypes = new Set();
        filters.categories = new Set();
        filters.employeeQuery = "";
        filters.openKey = "";
        filters.unassignedOnly = false;
        const range = defaultDateRange();
        filters.rangeFrom = range.from;
        filters.rangeTo = range.to;
        filters.calendarMonth = startOfMonth(new Date(range.to + "T00:00:00"));
        renderFilterPanel();
    }

    document.addEventListener("DOMContentLoaded", () => {
        wireFilterPanelEvents();

        const resultsWrap = $("intakeSearchResultsWrap");
        if (resultsWrap) {
            resultsWrap.addEventListener("click", (e) => {
                const photoEl = e.target.closest("[data-intake-photo-id]");
                if (!photoEl) return;
                const id = photoEl.getAttribute("data-intake-photo-id");
                const item = itemsById.get(id);
                if (item) openPhotoLightbox(item, id);
            });
        }

        // The home-screen card that used to open this is gone -- the header
        // menu (tasks.js's initTasksHeaderMenu) is now the only entry point,
        // calling this directly instead of synthesizing a click on a button
        // that no longer exists. #intakeSearchModal carries side-drawer-modal
        // permanently in the markup now, so there's no class to toggle here.
        window.__openIntakeSearchDrawer = function () {
            setModalOpen("intakeSearchModal", true);
            if (!lastFilters) {
                resetFiltersToDefault();
                void runSearch(true);
            }
        };
        const closeBtn = $("closeIntakeSearch");
        if (closeBtn) {
            closeBtn.addEventListener("click", () => {
                setModalOpen("intakeSearchModal", false);
                setModalOpen("intakeSearchPhotoModal", false);
            });
        }
        const closePhotoBtn = $("closeIntakeSearchPhoto");
        if (closePhotoBtn) closePhotoBtn.addEventListener("click", () => setModalOpen("intakeSearchPhotoModal", false));

        const goBtn = $("intakeSearchGoBtn");
        if (goBtn) goBtn.addEventListener("click", () => void runSearch(true));

        const filterToggleBtn = $("intakeSearchFilterToggle");
        if (filterToggleBtn) {
            applyFilterPanelExpanded();
            filterToggleBtn.addEventListener("click", () => {
                filterPanelExpanded = !filterPanelExpanded;
                applyFilterPanelExpanded();
            });
        }

        const resetBtn = $("intakeSearchResetBtn");
        if (resetBtn) {
            resetBtn.addEventListener("click", () => {
                resetFiltersToDefault();
                void runSearch(true);
            });
        }

        const moreBtn = $("intakeSearchMoreBtn");
        if (moreBtn) moreBtn.addEventListener("click", () => void runSearch(false));

        // Enter searches (from the name field or the employee field);
        // Escape closes whichever of the two modals is topmost.
        const searchModal = $("intakeSearchModal");
        if (searchModal) {
            searchModal.addEventListener("keydown", (e) => {
                if (e.key !== "Enter") return;
                if (e.target && (e.target.id === "intakeSearchQuery" || e.target.id === "intakeSearchEmployee")) {
                    void runSearch(true);
                }
            });
        }
        document.addEventListener("keydown", (e) => {
            if (e.key !== "Escape") return;
            const photoModal = $("intakeSearchPhotoModal");
            if (photoModal && photoModal.classList.contains("active")) {
                setModalOpen("intakeSearchPhotoModal", false);
                return;
            }
            if (searchModal && searchModal.classList.contains("active")) {
                setModalOpen("intakeSearchModal", false);
            }
        });

        const assignBtn = $("intakeAssignShkBtn");
        if (assignBtn) {
            assignBtn.addEventListener("click", () => {
                const copyValue = assignBtn.getAttribute("data-copy-value");
                if (copyValue) {
                    // Toast only -- swapping the button's own text caused a
                    // reflow (button height/row jumping for a frame).
                    const copyDone = () => toast("Скопировано: " + copyValue, "success");
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(copyValue).then(copyDone, copyDone);
                    } else {
                        copyDone();
                    }
                    return;
                }
                const form = $("intakeAssignShkForm");
                const input = $("intakeAssignShkInput");
                if (!form) return;
                assignBtn.style.display = "none";
                form.style.display = "grid";
                if (input) input.focus();
            });
        }
        const assignInput = $("intakeAssignShkInput");
        if (assignInput) {
            assignInput.addEventListener("input", updatePreview);
            assignInput.addEventListener("keydown", (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    void confirmAssignSticker();
                }
            });
        }
        const assignCancel = $("intakeAssignShkCancel");
        if (assignCancel) {
            assignCancel.addEventListener("click", () => {
                const form = $("intakeAssignShkForm");
                if (form) form.style.display = "none";
                if (assignBtn) assignBtn.style.display = "";
            });
        }
    });
})();
