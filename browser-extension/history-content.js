(() => {
    const corporateOrigin = "https://wms.wbwh.tech";
    const searchOrigin = "https://mevukolov.github.io";
    const searchPage = searchOrigin + "/WMSplus/search.html";
    if (location.origin !== corporateOrigin) return;

    const timestamp = new Intl.DateTimeFormat("ru-RU", {
        timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3,
    });
    const inserted = new Set();
    let active;
    let request;
    let events = [];
    let previousRows = [];
    let refreshFrame = 0;

    const controls = document.createElement("div");
    const shadow = controls.attachShadow({ mode: "closed" });
    const style = new CSSStyleSheet();
    style.replaceSync(`
        :host { display: block; margin: 8px 0; font: 14px/1.35 system-ui, sans-serif; }
        div { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
        button { padding: 6px 12px; color: #fff; background: #5934df; border: 0; border-radius: 8px; font: inherit; cursor: pointer; }
        a { color: #5330cc; font-weight: 650; }
        span { color: #525268; }
        ol { max-height: min(28vh, 240px); overflow: auto; margin: 8px 0 0; padding: 0; list-style: none; }
        li { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 4px 0; padding: 6px 10px; border-radius: 6px; color: #242038; background: #f4efff; }
        time { color: #525268; font-variant-numeric: tabular-nums; }
    `);
    shadow.adoptedStyleSheets = [style];
    const bar = document.createElement("div");
    const reload = document.createElement("button");
    reload.type = "button";
    reload.textContent = "Загрузить события WMS+";
    const details = document.createElement("a");
    details.textContent = "Детали в WMS+";
    details.target = "_blank";
    details.rel = "noopener noreferrer";
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    bar.append(reload, details, status);
    const fallback = document.createElement("ol");
    fallback.setAttribute("aria-label", "События WMS+");
    fallback.hidden = true;
    shadow.append(bar, fallback);

    function readProduct() {
        if (!onHistoryPage()) return null;
        const view = document.querySelector("app-goods-history");
        const title = view?.querySelector("app-goods-title");
        if (!title) return null;
        const identifier = [...title.querySelectorAll(":scope > span")]
            .map((item) => item.textContent.trim().match(/^Идентификатор товара\s+(\d{6,32})$/))
            .find(Boolean);
        const body = view.querySelector("table tbody");
        return identifier ? { title, shk: identifier[1], body } : null;
    }

    function onHistoryPage() {
        return /^\/goods\/status\/history\/?$/.test(location.pathname);
    }

    function removeRows() {
        inserted.forEach((row) => row.remove());
        inserted.clear();
        previousRows = [];
    }

    function corporateTime(value) {
        const match = value?.trim().match(/^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2}):(\d{2})(?:[:.](\d{3}))?/);
        if (!match) return NaN;
        const [, day, month, year, hour, minute, second, ms = "000"] = match;
        return Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}.${ms}+03:00`);
    }

    function formatTimestamp(value) {
        return timestamp.format(value).replace(", ", " ").replace(/,(\d{3})$/, ":$1");
    }

    function drawRows(body) {
        if (!body || !events.length) return false;
        const viewport = body.closest("wh-scroll-container") || body;
        if (!viewport.clientHeight || !viewport.clientWidth || !body.getClientRects().length
            || getComputedStyle(body).visibility !== "visible") return false;
        const table = body.parentElement;
        const headers = [...(table.tHead?.rows[0]?.cells || [])];
        const dateIndex = headers.findIndex((cell) => cell.classList.contains("mat-column-dt"));
        const statusIndex = headers.findIndex((cell) => cell.classList.contains("mat-column-state_id"));
        const descriptionIndex = headers.findIndex((cell) => cell.classList.contains("mat-column-state_descr"));
        const actorIdIndex = headers.findIndex((cell) => cell.classList.contains("mat-column-state_employee_id"));
        const actorNameIndex = headers.findIndex((cell) => cell.classList.contains("mat-column-state_employee_name"));
        if ([dateIndex, statusIndex, descriptionIndex].includes(-1)) return false;
        const nativeRows = [...body.rows].filter((row) => !inserted.has(row))
            .map((row) => ({ row, date: row.cells[dateIndex]?.textContent }));
        if (previousRows.length === nativeRows.length
            && nativeRows.every(({ row, date }, i) => row === previousRows[i].row && date === previousRows[i].date)
            && inserted.size === events.length && [...inserted].every((row) => row.parentElement === body)) return true;
        removeRows();
        previousRows = nativeRows;

        const timedRows = nativeRows.map(({ row, date }) => ({ row, at: corporateTime(date) }))
            .filter(({ at }) => Number.isFinite(at));
        const ascending = timedRows[0]?.at < timedRows.at(-1)?.at;
        const ordered = ascending ? [...events].reverse() : events;
        let next = 0;
        const firstNativeRow = nativeRows[0]?.row;
        const cellClasses = firstNativeRow ? [...firstNativeRow.cells].map((cell) => cell.className) : [];
        ordered.forEach(({ at, label, actorId, actorName }) => {
            while (next < timedRows.length && (ascending ? timedRows[next].at <= at : timedRows[next].at >= at)) next++;
            const row = body.insertRow(timedRows[next]?.row.sectionRowIndex ?? -1);
            row.className = firstNativeRow?.className || "";
            row.dataset.wmsplusHistoryEvent = "true";
            row.style.backgroundColor = "#f4efff";
            inserted.add(row);
            headers.forEach((_, index) => {
                const cell = row.insertCell();
                cell.className = cellClasses[index] || "";
                if (index === dateIndex) cell.textContent = formatTimestamp(at);
                if (index === statusIndex) {
                    const pill = document.createElement("span");
                    pill.className = "wmsplus-status-pill";
                    pill.textContent = "WMS+";
                    Object.assign(pill.style, {
                        display: "inline-block", padding: "2px 8px", borderRadius: "10px",
                        backgroundColor: "#e9e1ff", color: "#4b28be", fontWeight: "700",
                    });
                    cell.append(pill);
                }
                if (index === descriptionIndex) cell.textContent = label;
                if (index === actorIdIndex) cell.textContent = actorId || "—";
                if (index === actorNameIndex) cell.textContent = actorName || "—";
            });
        });
        return true;
    }

    function drawFallback() {
        fallback.replaceChildren(...events.map(({ at, label, actorId, actorName }) => {
            const item = document.createElement("li");
            const time = document.createElement("time");
            time.dateTime = new Date(at).toISOString();
            time.textContent = formatTimestamp(at);
            item.append(time, ["WMS+", label, actorName, actorId && "ID " + actorId].filter(Boolean).join(" · "));
            return item;
        }));
    }

    function reconcile() {
        refreshFrame = 0;
        const product = readProduct();
        if (!product && !active) return;
        const changed = product?.shk !== active?.shk;
        if (changed) {
            closeRequest();
            active = product;
            events = [];
            removeRows();
            fallback.replaceChildren();
            fallback.hidden = true;
            status.textContent = "";
            reload.textContent = "Загрузить события WMS+";
            if (!product) {
                controls.remove();
                return;
            }
        }
        // The corporate history grid has two rows: title and scroll viewport.
        // Keep the extension inside the title so the viewport stays in 1fr.
        if (controls.parentElement !== product.title) product.title.append(controls);
        details.href = searchPage + "#shk=" + product.shk;
        if (changed) loadHistory();
        const inline = drawRows(product.body);
        fallback.hidden = inline || !events.length;
    }

    function closeRequest() {
        if (!request) return;
        clearTimeout(request.timeout);
        request.overlay.close();
        request = null;
    }

    function loadHistory(interactive = false) {
        if (!active) return;
        closeRequest();
        const shk = active.shk;
        const requestId = crypto.randomUUID();
        const url = details.href + "&wmsHistory=" + requestId;
        status.textContent = "Загружаем события WMS+…";
        const overlay = globalThis.wmsPlusShowSearchOverlay(url, (frame) => {
            if (request?.requestId === requestId) {
                frame.contentWindow.postMessage({ type: "wmsplus-history-request", requestId, shk }, searchOrigin);
            }
        }, {
            id: "wmsplus-extension-history-auth",
            hidden: !interactive,
            onDismiss: () => {
                if (request?.requestId !== requestId) return;
                closeRequest();
                status.textContent = events.length ? "Событий WMS+ · " + events.length : "Нажмите кнопку, чтобы загрузить события WMS+.";
            },
        });
        const timeout = setTimeout(() => {
            if (request?.requestId !== requestId) return;
            closeRequest();
            status.textContent = "Не удалось загрузить события WMS+. Попробуйте ещё раз.";
        }, 15000);
        request = { requestId, shk, overlay, timeout };
    }

    window.addEventListener("message", (event) => {
        if (!request || event.origin !== searchOrigin || event.source !== request.overlay.frame.contentWindow) return;
        const message = event.data;
        if (message?.type !== "wmsplus-history-response" || message.requestId !== request.requestId
            || message.shk !== request.shk || message.shk !== readProduct()?.shk) return;
        if (message.status === "sign_in") {
            clearTimeout(request.timeout);
            request.overlay.show();
            status.textContent = "Войдите в WMS+, чтобы загрузить историю.";
            return;
        }
        if (!Array.isArray(message.events)) {
            closeRequest();
            status.textContent = message.status === "forbidden"
                ? "Для истории нужен доступ к «Задачам ОПП» в WMS+."
                : "Не удалось загрузить события WMS+.";
            return;
        }
        events = message.events.slice(0, 100)
            .filter((entry) => typeof entry?.at === "string" && typeof entry.label === "string" && entry.label.length <= 160)
            .map(({ at, label, actor_id, actor_name }) => ({
                at: Date.parse(at),
                label,
                actorId: typeof actor_id === "string" && /^\d{1,32}$/.test(actor_id) ? actor_id : "",
                actorName: typeof actor_name === "string" ? actor_name.slice(0, 160).trim() : "",
            }))
            .filter(({ at }) => Number.isFinite(at))
            .sort((a, b) => b.at - a.at);
        closeRequest();
        removeRows();
        drawFallback();
        reconcile();
        status.textContent = events.length ? "Событий WMS+ · " + events.length : "По этому ШК событий WMS+ нет.";
        reload.textContent = "Обновить события WMS+";
    });

    reload.addEventListener("click", () => loadHistory(true));
    const scheduleReconcile = () => {
        if (!refreshFrame && (active || onHistoryPage())) refreshFrame = requestAnimationFrame(reconcile);
    };
    const observer = new MutationObserver(scheduleReconcile);
    observer.observe(document.body, {
        childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ["class", "style", "hidden"],
    });
    window.addEventListener("resize", scheduleReconcile);
    window.addEventListener("popstate", scheduleReconcile);
    reconcile();
})();
