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
    const commentCells = new Set();
    const expandedCells = new Map();
    const incidentTypes = new Map([["Два ШК", "two"], ["Пустая упаковка", "empty"]]);
    const taskStatuses = new Map([
        ["active", "Активная задача"],
        ["none", "Нет задачи"],
        ["completed", "Завершенная задача"],
        ["deferred", "Отложенная задача"],
    ]);
    const eventCodes = new Map([
        ["Генерация ШК", "GENR"],
        ["Создана задача ОПП", "TASK"],
        ["Задача ОПП переоткрыта", "REPN"],
        ["Задача ОПП переоткрыта автоматически", "REPA"],
        ["Задача ОПП закрыта автоматически", "TFIN"],
        ["Найден товар без ШК", "FWSH"],
        ["ШК добавлен в предсписок", "WOLS"],
        ["Решение предсписка", "WOLD"],
        ["КО · ШК получен", "KOTA"],
        ["КО · Нет разделения", "KONO"],
        ["КО · Вина исполнителя", "KOGT"],
        ["КО · Отправлен запрос", "KOSM"],
        ["КО · Требуется перенос", "KONR"],
        ["КО · Отправлено на пересчет", "KOSR"],
        ["КО · Заявка переоткрыта", "KORN"],
        ["КО · Заявка переоткрыта автоматически", "KORA"],
        ["Фиксация · Два ШК", "2SHK"],
        ["Фиксация · Пустая упаковка", "2EPC"],
    ]);
    const verdictCodes = new Map([
        ["Найден/Релиз/Списан", ["MOVE", "green"]],
        ["Нет на МХ/Не найден", ["LOST", "red"]],
        ["Отправлен на релиз", ["RELS", "yellow"]],
        ["Отправлен на списание ревизией", ["REVT", "yellow"]],
        ["Отправлен запрос", ["RQST", "yellow"]],
        ["Аннулирование после списания", ["NLFY", "yellow"]],
        ["Исключён из автосписания", ["EXLD"]],
        ["Отправлен на аннулирование", ["NLST", "yellow"]],
    ]);
    let active;
    let request;
    let specialOverlay;
    let commentTable;
    const renamedHeaders = new Map();
    let enabled = true;
    let events = [];
    let previousRows = [];
    let previousRowHeight = 0;
    let openComment;
    let verdictEditor;
    let refreshFrame = 0;

    const controls = document.createElement("div");
    const shadow = controls.attachShadow({ mode: "closed" });
    const style = new CSSStyleSheet();
    style.replaceSync(`
        :host { display: block; margin: 8px 0; font: 14px/1.35 system-ui, sans-serif; }
        :host([hidden]) { display: none; }
        div { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
        button { padding: 4px 10px; color: #9a3412; background: #ffedd5; border: 1px solid #fed7aa; border-radius: 999px; font: inherit; font-weight: 700; cursor: pointer; }
        span { color: #525268; }
        ol { max-height: min(28vh, 240px); overflow: auto; margin: 8px 0 0; padding: 0; list-style: none; }
        li { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 4px 0; padding: 6px 10px; border-radius: 6px; color: #242038; background: #f4efff; }
        li[data-wmsplus-history-tone="green"] { background: #dcf4e4; }
        li[data-wmsplus-history-tone="red"] { background: #ffe2e2; }
        li[data-wmsplus-history-tone="yellow"] { background: #fff1ca; }
        time { color: #525268; font-variant-numeric: tabular-nums; }
    `);
    shadow.adoptedStyleSheets = [style];
    const bar = document.createElement("div");
    const pills = document.createElement("div");
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    bar.append(pills, status);
    const fallback = document.createElement("ol");
    fallback.setAttribute("aria-label", "События WMS+");
    fallback.hidden = true;
    shadow.append(bar, fallback);
    controls.hidden = true;

    const taskPill = document.createElement("span");
    taskPill.className = "wmsplus-item-task-status";
    taskPill.setAttribute("role", "status");
    taskPill.hidden = true;
    let reopenTargets = [];
    let reopenDialog;

    const verdictBar = document.createElement("section");
    verdictBar.className = "wmsplus-history-verdict";
    verdictBar.hidden = true;
    let canAddVerdict = false;
    const verdictButton = document.createElement("button");
    verdictButton.type = "button";
    verdictButton.textContent = "Добавить вердикт";
    verdictButton.addEventListener("click", openVerdictEditor);
    verdictBar.append(verdictButton);

    let verdictMenu;
    let historyMenu;
    const violationChoiceLabels = new Map([["zone", "Участок"], ["type", "Тип нарушения"]]);

    function menuButton(label, action) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.addEventListener("click", action);
        return button;
    }

    function navigateMenu(menu, event) {
        if (!menu?.contains(event.target) || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = [...menu.querySelectorAll("button")];
        const index = buttons.indexOf(document.activeElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
            : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
    }

    function closeVerdictMenu(notify = false) {
        if (!verdictMenu) return;
        const choice = verdictMenu.dataset.choice;
        const type = choice ? "wmsplus-violation-choice-dismiss" : "wmsplus-verdict-menu-dismiss";
        verdictMenu.remove();
        verdictMenu = null;
        if (notify) verdictEditor?.frame.contentWindow?.postMessage({ type, choice }, searchOrigin);
    }

    function showVerdictMenu({ labels, selected, left, top }, choice) {
        if (!Array.isArray(labels) || !labels.length || !Number.isFinite(left) || !Number.isFinite(top)) return;
        closeVerdictMenu();
        closeHistoryMenu();
        const frame = verdictEditor.frame.getBoundingClientRect();
        const menu = document.createElement("div");
        menu.className = "wmsplus-verdict-menu";
        if (choice) menu.dataset.choice = choice;
        menu.setAttribute("role", "group");
        menu.setAttribute("aria-label", violationChoiceLabels.get(choice) || "Вердикт");
        menu.style.left = Math.max(8, Math.min(innerWidth - 288, frame.left + left)) + "px";
        menu.style.bottom = Math.max(8, innerHeight - frame.top - top + 8) + "px";
        menu.style.maxHeight = Math.max(80, frame.top + top - 16) + "px";
        labels.forEach((label, index) => {
            if (typeof label !== "string") return;
            const button = menuButton(label, () => {
                const type = choice ? "wmsplus-violation-choice-select" : "wmsplus-verdict-menu-select";
                verdictEditor?.frame.contentWindow?.postMessage({ type, choice, index, label }, searchOrigin);
                closeVerdictMenu();
            });
            if (index === selected) button.setAttribute("aria-current", "true");
            menu.append(button);
        });
        document.body.append(menu);
        verdictMenu = menu;
        (menu.querySelector('[aria-current="true"]') || menu.firstElementChild)?.focus({ preventScroll: true });
    }

    document.addEventListener("pointerdown", (event) => {
        if (verdictMenu && !verdictMenu.contains(event.target)) closeVerdictMenu(true);
        if (historyMenu && !historyMenu.contains(event.target)) closeHistoryMenu();
    });
    document.addEventListener("keydown", (event) => {
        navigateMenu(historyMenu || verdictMenu, event);
        if (event.key !== "Escape") return;
        closeVerdictMenu(true);
        closeHistoryMenu();
    });
    window.addEventListener("resize", () => { closeVerdictMenu(true); closeHistoryMenu(); });
    document.addEventListener("scroll", (event) => {
        if (historyMenu && !historyMenu.contains(event.target)) closeHistoryMenu();
    }, true);

    let selectedCulpritRow;
    function markCulprit(row) {
        for (const badge of selectedCulpritRow?.querySelectorAll(".wmsplus-culprit-pill") || []) {
            badge.replaceWith(...badge.childNodes);
        }
        selectedCulpritRow?.classList.remove("wmsplus-culprit-selected");
        selectedCulpritRow = row;
        row?.classList.add("wmsplus-culprit-selected");
        for (const cell of row?.querySelectorAll(".mat-column-state_employee_id, .mat-column-state_employee_name") || []) {
            if (!cell.textContent.trim()) continue;
            const badge = document.createElement("span");
            badge.className = "wmsplus-culprit-pill";
            badge.append(...cell.childNodes);
            cell.append(badge);
        }
    }

    function setCulpritPicking(enabled) {
        readProduct()?.body?.classList.toggle("wmsplus-pick-culprit", enabled);
    }

    document.addEventListener("click", (event) => {
        const row = event.target.closest?.(".wmsplus-pick-culprit > tr");
        const id = row?.querySelector(".mat-column-state_employee_id")?.textContent.trim();
        if (!verdictEditor || !row || !/^\d{1,20}$/.test(id)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        setCulpritPicking(false);
        markCulprit(row);
        const name = row.querySelector(".mat-column-state_employee_name")?.textContent.trim();
        verdictEditor.frame.contentWindow?.postMessage({ type: "wmsplus-violation-culprit", id, name }, searchOrigin);
    }, true);

    function closeVerdictEditor() {
        if (!verdictEditor) return;
        clearTimeout(verdictEditor.timeout);
        closeVerdictMenu();
        setCulpritPicking(false);
        markCulprit(null);
        verdictEditor.frame.remove();
        verdictEditor = null;
        verdictBar.hidden = !canAddVerdict;
        verdictBar.removeAttribute("aria-busy");
        verdictButton.hidden = false;
        verdictButton.disabled = false;
        if (verdictButton.isConnected && !verdictBar.hidden) verdictButton.focus({ preventScroll: true });
    }

    function openVerdictEditor() {
        if (verdictEditor || !active?.verdictAccess || verdictBar.hidden) return;
        const frame = document.createElement("iframe");
        frame.className = "wmsplus-history-verdict-editor";
        frame.title = "Вердикт WMS+ по ШК " + active.shk;
        frame.referrerPolicy = "no-referrer";
        frame.sandbox.value = "allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";
        frame.allow = "clipboard-write";
        frame.hidden = true;
        frame.src = searchOrigin + "/WMSplus/tasks-wms.html?headerMenu=19&inlineVerdict=1&verdictShk=" + active.shk;
        verdictEditor = { frame, shk: active.shk, timeout: setTimeout(closeVerdictEditor, 20000) };
        verdictButton.disabled = true;
        verdictBar.setAttribute("aria-busy", "true");
        verdictBar.append(frame);
    }

    function showTaskStatus(value, targets) {
        const label = taskStatuses.get(value);
        reopenTargets = value === "completed" && Array.isArray(targets) ? targets : [];
        if (reopenTargets.length) taskPill.tabIndex = 0;
        else taskPill.removeAttribute("tabindex");
        taskPill.title = reopenTargets.length ? "Действия с задачей доступны по правому клику" : "";
        taskPill.hidden = !label;
        if (label) {
            taskPill.textContent = label;
            taskPill.dataset.taskStatus = value;
        }
    }

    const toggleLabel = document.createElement("label");
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = true;
    const toggleText = document.createElement("span");
    toggleText.textContent = "Движение товара WMS+";
    toggleLabel.append(toggle, toggleText);
    Object.assign(toggleLabel.style, {
        display: "inline-flex", alignItems: "center", gap: "8px", paddingInline: "8px",
        cursor: "pointer", whiteSpace: "nowrap", verticalAlign: "middle", position: "relative",
    });
    Object.assign(toggle.style, {
        width: "18px", height: "18px", margin: "0", accentColor: "var(--mat-sys-primary, #d40073)",
        cursor: "pointer",
    });

    function readProduct() {
        if (!onHistoryPage()) return null;
        const view = document.querySelector("app-goods-history");
        const title = view?.querySelector("app-goods-title");
        if (!title) return null;
        const identifier = [...title.querySelectorAll(":scope > span")]
            .map((item) => item.textContent.trim().match(/^Идентификатор товара\s+(\d{6,32})$/))
            .find(Boolean);
        const pending = document.documentElement.dataset.wmsplusPendingShk;
        if (pending && new URLSearchParams(location.search).get("id") === pending && identifier?.[1] !== pending) return null;
        const body = view.querySelector("table tbody");
        return identifier ? {
            title, shk: identifier[1], body, view,
            historyAccess: document.body.hasAttribute("data-wmsplus-history-access"),
            taskStatusAccess: document.body.hasAttribute("data-wmsplus-task-status-access"),
            verdictAccess: document.body.hasAttribute("data-wmsplus-verdict-access"),
        } : null;
    }

    function onHistoryPage() {
        return /^\/goods\/status\/history\/?$/.test(location.pathname)
            && (document.body.hasAttribute("data-wmsplus-history-access") || document.body.hasAttribute("data-wmsplus-task-status-access")
                || document.body.hasAttribute("data-wmsplus-verdict-access"))
            && !document.querySelector("mat-sidenav-content[data-wmsplus-workspace-active]");
    }

    function removeRows() {
        closeComment();
        inserted.forEach((row) => row.remove());
        inserted.clear();
        previousRows = [];
        previousRowHeight = 0;
    }

    function removeCommentColumn() {
        renamedHeaders.forEach((label, cell) => { if (cell.isConnected) cell.textContent = label; });
        renamedHeaders.clear();
        commentCells.forEach((cell) => cell.remove());
        commentCells.clear();
        expandedCells.forEach((colSpan, cell) => { cell.colSpan = colSpan; });
        expandedCells.clear();
        commentTable = null;
    }

    function copyTableScope(source, target) {
        source?.getAttributeNames().filter((name) => name.startsWith("_ngcontent-"))
            .forEach((name) => target.setAttribute(name, ""));
    }

    function addCommentColumn(table, headers, nativeRows, index) {
        if (table !== commentTable) removeCommentColumn();
        commentTable = table;
        const description = headers[index];
        let heading = description.nextElementSibling;
        if (!commentCells.has(heading)) {
            heading = description.cloneNode(false);
            heading.removeAttribute("id");
            heading.classList.remove("mat-column-state_descr", "cdk-column-state_descr");
            heading.classList.add("wmsplus-comment");
            heading.setAttribute("scope", "col");
            heading.textContent = "+";
            heading.setAttribute("aria-label", "Комментарий");
            description.after(heading);
            commentCells.add(heading);
        }
        if (heading.style.top !== description.style.top) heading.style.top = description.style.top;
        if (heading.style.zIndex !== description.style.zIndex) heading.style.zIndex = description.style.zIndex;
        nativeRows.forEach(({ row }) => {
            const cells = [...row.cells].filter((cell) => !commentCells.has(cell));
            if (cells.length === headers.length) {
                if (commentCells.has(cells[index].nextElementSibling)) return;
                const cell = document.createElement("td");
                cell.className = cells[index].className;
                copyTableScope(cells[index], cell);
                cell.classList.remove("mat-column-state_descr", "cdk-column-state_descr");
                cell.classList.add("wmsplus-comment");
                cells[index].after(cell);
                commentCells.add(cell);
            } else if (cells.length === 1 && cells[0].colSpan === headers.length && !expandedCells.has(cells[0])) {
                expandedCells.set(cells[0], cells[0].colSpan);
                cells[0].colSpan += 1;
            }
        });
        commentCells.forEach((cell) => { if (!cell.isConnected) commentCells.delete(cell); });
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

    function historyActorName(value) {
        const name = typeof value === "string" ? value.slice(0, 160).trim() : "";
        return name === "Система" ? "wmsplus" : name;
    }

    function presentEvent(label) {
        const separator = label.indexOf(" · ");
        const kind = separator === -1 ? label : label.slice(0, separator);
        if (kind === "Задача ОПП завершена" || kind === "Задача ОПП отложена") {
            const verdict = separator === -1 ? "" : label.slice(separator + 3).trim();
            if (kind === "Задача ОПП отложена" && (!verdict || verdict === "Не выбран")) {
                return { code: "DLAY", tone: "yellow", description: kind };
            }
            const [code, tone] = verdictCodes.get(verdict) || ["WMS+"];
            return { code, tone, description: verdict || "Вердикт недоступен" };
        }
        const code = eventCodes.get(label) || eventCodes.get(kind) || "WMS+";
        return { code, description: label };
    }

    function historyIcon(kind) {
        const ns = "http://www.w3.org/2000/svg";
        const icon = document.createElementNS(ns, "svg");
        icon.setAttribute("viewBox", "0 0 24 24");
        icon.setAttribute("fill", "none");
        icon.setAttribute("stroke", "currentColor");
        icon.setAttribute("stroke-width", "2");
        icon.setAttribute("stroke-linecap", "round");
        icon.setAttribute("stroke-linejoin", "round");
        icon.setAttribute("aria-hidden", "true");
        const path = document.createElementNS(ns, "path");
        const shapes = {
            plus: "M12 5v14M5 12h14",
            comment: "M4 5h16v11H9l-5 4zm4 4h8m-8 3h6",
            incident: "M12 5v9m0 4h.01",
            arrowUp: "M12 19V5m-6 6 6-6 6 6",
        };
        path.setAttribute("d", shapes[kind]);
        icon.append(path);
        return icon;
    }

    function closeComment() {
        if (!openComment) return;
        openComment.button.setAttribute("aria-expanded", "false");
        openComment.button.removeAttribute("aria-controls");
        openComment.row.remove();
        openComment = null;
    }

    function requestUrl(detail, text) {
        const links = `${detail} ${text}`.match(/https?:\/\/[^\s<>"']+/gi) || [];
        for (const candidate of [detail, ...links.map((link) => link.replace(/[.,;!?\)\]]+$/, ""))]) {
            if (!/^https?:\/\/\S+$/i.test(candidate)) continue;
            try {
                const url = new URL(candidate);
                if (!url.username && !url.password) return url.href;
            } catch { /* Leave invalid URLs as text. */ }
        }
        return "";
    }

    function putComment(cell, text, row, sentRequest, requestDetail, incident) {
        const caption = incident?.incidentType || (sentRequest ? "Запрос" : "Комментарий");
        const icon = incident ? "incident" : sentRequest ? "arrowUp" : "comment";
        if (sentRequest) {
            const href = requestUrl(requestDetail, text);
            if (href) {
                const link = document.createElement("a");
                link.className = "wmsplus-history-comment-button";
                link.href = href;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                link.setAttribute("aria-label", "Открыть запрос в новой вкладке");
                link.append(historyIcon(icon));
                cell.append(link);
                return;
            }
            text = [...new Set([requestDetail, text].filter(Boolean))].join("\n") || "Детали запроса отсутствуют.";
        }
        if (!text && !incident) return;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "wmsplus-history-comment-button";
        button.setAttribute("aria-label", caption);
        button.setAttribute("aria-expanded", "false");
        button.append(historyIcon(icon));
        button.addEventListener("click", () => {
            const wasOpen = openComment?.button === button;
            closeComment();
            if (wasOpen) return;

            const detail = document.createElement("tr");
            detail.className = "mat-mdc-row detail-row wmsplus-history-detail";
            detail.id = "wmsplus-comment-" + crypto.randomUUID();
            copyTableScope(row, detail);
            const box = detail.insertCell();
            box.className = "mat-mdc-cell";
            box.colSpan = row.cells.length;
            copyTableScope(cell, box);
            const table = document.createElement("table");
            const head = table.createTHead().insertRow();
            const label = document.createElement("th");
            label.className = "mat-mdc-header-cell";
            label.scope = "col";
            label.textContent = caption;
            copyTableScope(cell, label);
            head.append(label);
            const value = table.createTBody().insertRow().insertCell();
            value.className = "mat-mdc-cell";
            copyTableScope(cell, value);
            if (incident) {
                const details = document.createElement("dl");
                details.className = "wmsplus-history-incident";
                const responsible = [incident.actorId, incident.actorName].filter(Boolean).join(" · ");
                const fields = [
                    ["Дата", formatTimestamp(incident.at)],
                    ["ШК", incident.shk],
                    ["Второй ШК", incident.otherShk],
                    ["Склад", incident.warehouse],
                    ["Ответственный", responsible],
                    ["Комментарий", text],
                ];
                for (const [name, content] of fields) {
                    if (!content) continue;
                    const term = document.createElement("dt");
                    const description = document.createElement("dd");
                    term.textContent = name;
                    description.textContent = content;
                    details.append(term, description);
                }
                value.append(details);
                const links = document.createElement("div");
                links.className = "wmsplus-history-attachments";
                incident.attachments.forEach((href, index) => {
                    const link = document.createElement("a");
                    link.href = href;
                    link.target = "_blank";
                    link.rel = "noopener noreferrer";
                    link.textContent = "Вложение " + (index + 1);
                    links.append(link);
                });
                if (!links.childElementCount) links.textContent = "Вложения отсутствуют";
                value.append(links);
            } else value.textContent = text;
            box.append(table);
            openComment = { row: detail, button };
            button.setAttribute("aria-expanded", "true");
            button.setAttribute("aria-controls", detail.id);
            row.after(detail);
        });
        cell.append(button);
    }

    let historyNotes = [];
    let noteDialog;
    const eventRowKeys = new WeakMap();

    function historyRowKey(row) {
        if (eventRowKeys.has(row)) return eventRowKeys.get(row);
        if (!row || row.cells.length < 2) return "";
        const date = row.querySelector(".mat-column-dt");
        const time = corporateTime(date?.textContent);
        if (!Number.isFinite(time)) return "";
        const columns = [...row.cells].filter((cell) => {
            const column = [...cell.classList].find((name) => name.startsWith("mat-column-"));
            return column && column !== "mat-column-dt" && !cell.classList.contains("wmsplus-comment");
        }).map((cell) => cell.textContent.trim().replace(/\s+/g, " ").slice(0, 100));
        return JSON.stringify(["wms", time, ...columns]);
    }

    function renderRowNotes(body) {
        if (!body) return;
        const header = [...(body.parentElement.tHead?.rows[0]?.cells || [])]
            .find((cell) => cell.classList.contains("wmsplus-comment") || renamedHeaders.get(cell) === "Комментарий");
        if (!header) return;
        const indexed = new Map();
        for (const note of historyNotes) {
            if (!indexed.has(note.row_key)) indexed.set(note.row_key, []);
            indexed.get(note.row_key).push(note);
        }
        for (const row of body.rows) {
            const cell = row.cells[header.cellIndex];
            if (!cell) continue;
            const key = historyRowKey(row);
            const notes = indexed.get(key);
            const current = cell.querySelector(":scope > .wmsplus-row-note");
            if (!notes?.length) { current?.remove(); continue; }
            const signature = notes.map((note) => note.id).join(",");
            if (current?.dataset.signature === signature) continue;
            current?.remove();
            const text = notes.map((note) => [note.author_name || note.author_id, note.note].filter(Boolean).join(" · ")).join("\n");
            putComment(cell, text, row, false, "");
            cell.lastElementChild.classList.add("wmsplus-row-note");
            cell.lastElementChild.dataset.signature = signature;
        }
    }

    function openNoteDialog(key) {
        noteDialog?.remove();
        const dialog = document.createElement("dialog");
        dialog.className = "wmsplus-note-dialog";
        const form = document.createElement("form");
        const label = document.createElement("label");
        label.textContent = "Комментарий к строке";
        const input = document.createElement("textarea");
        input.required = true;
        input.maxLength = 2000;
        input.rows = 3;
        input.placeholder = "Введите комментарий";
        label.append(input);
        const feedback = document.createElement("p");
        feedback.setAttribute("role", "status");
        const save = document.createElement("button");
        save.type = "submit";
        save.className = "wmsplus-dialog-primary";
        save.textContent = "Сохранить";
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.textContent = "Отмена";
        cancel.addEventListener("click", () => dialog.close());
        dialog.addEventListener("close", () => {
            dialog.remove();
            if (noteDialog === dialog) noteDialog = null;
        });
        const actions = document.createElement("div");
        actions.className = "wmsplus-dialog-actions";
        actions.append(cancel, save);
        form.append(label, feedback, actions);
        form.addEventListener("submit", (submit) => {
            submit.preventDefault();
            const value = input.value.trim();
            if (!value || request?.note || request?.reopen || readProduct()?.shk !== active?.shk) return;
            save.disabled = true;
            loadHistory({ note: { key, text: value, dialog, feedback, save } });
        });
        dialog.append(form);
        document.body.append(dialog);
        noteDialog = dialog;
        dialog.showModal();
        input.focus();
    }

    function closeHistoryMenu() {
        historyMenu?.remove();
        historyMenu = null;
    }

    function showHistoryMenu(menu, event, anchorElement) {
        closeHistoryMenu();
        closeVerdictMenu(true);
        document.body.append(menu);
        const rect = menu.getBoundingClientRect();
        const anchor = event.detail === 0 && !event.clientX && !event.clientY ? anchorElement.getBoundingClientRect() : null;
        menu.style.left = Math.max(8, Math.min(innerWidth - rect.width - 8, anchor?.left ?? event.clientX)) + "px";
        menu.style.top = Math.max(8, Math.min(innerHeight - rect.height - 8, anchor?.bottom ?? event.clientY)) + "px";
        historyMenu = menu;
        menu.firstElementChild?.focus({ preventScroll: true });
    }

    function openReopenDialog() {
        if (!reopenTargets.length || !active?.verdictAccess) return;
        const targets = reopenTargets;
        const shk = active.shk;
        const dialog = document.createElement("dialog");
        dialog.className = "wmsplus-note-dialog";
        const form = document.createElement("form");
        const heading = document.createElement("h3");
        heading.textContent = "Переоткрыть задачу?";
        const summary = document.createElement("p");
        const select = document.createElement("select");
        select.setAttribute("aria-label", "Завершённая задача");
        for (const [index, target] of targets.entries()) {
            const option = document.createElement("option");
            option.value = String(index);
            const date = Date.parse(target.completed_at || target.updated_at);
            option.textContent = [target.label, target.task_type, Number.isFinite(date) ? timestamp.format(date) : ""]
                .filter(Boolean).join(" · ");
            select.append(option);
        }
        select.hidden = targets.length === 1;
        function updateSummary() {
            const target = targets[Number(select.value)];
            summary.textContent = target.item_count > 1
                ? target.label + " · Будет переоткрыта вся задача на " + target.item_count + " ШК."
                : target.label + " · ШК " + shk;
        }
        select.addEventListener("change", updateSummary);
        updateSummary();
        const feedback = document.createElement("p");
        feedback.setAttribute("role", "status");
        const actions = document.createElement("div");
        actions.className = "wmsplus-dialog-actions";
        const save = document.createElement("button");
        save.type = "submit";
        save.className = "wmsplus-dialog-primary";
        save.textContent = "Да, переоткрыть";
        actions.append(menuButton("Отмена", () => dialog.close()), save);
        form.append(heading, select, summary, feedback, actions);
        form.addEventListener("submit", (event) => {
            event.preventDefault();
            if (request?.reopen || request?.note || readProduct()?.shk !== shk) return;
            const target = targets[Number(select.value)];
            save.disabled = true;
            loadHistory({ reopen: { taskId: target.task_id, updatedAt: target.updated_at, dialog, feedback, save } });
        });
        dialog.addEventListener("close", () => {
            dialog.remove();
            if (reopenDialog === dialog) reopenDialog = null;
        });
        dialog.append(form);
        document.body.append(dialog);
        reopenDialog = dialog;
        dialog.showModal();
    }

    taskPill.addEventListener("contextmenu", (event) => {
        if (!reopenTargets.length || !active?.verdictAccess || request?.note || request?.reopen) return;
        event.preventDefault();
        const menu = document.createElement("div");
        menu.className = "wmsplus-verdict-menu wmsplus-history-menu";
        menu.setAttribute("role", "group");
        menu.setAttribute("aria-label", "Действия с задачей");
        menu.append(menuButton("Переоткрыть задачу", () => {
            closeHistoryMenu();
            openReopenDialog();
        }));
        showHistoryMenu(menu, event, taskPill);
    });

    document.addEventListener("contextmenu", (event) => {
        const row = event.target.closest?.("app-goods-history tbody > tr");
        if (!enabled || !active?.historyAccess || request?.note || !row || row.parentElement !== readProduct()?.body) return;
        const key = historyRowKey(row);
        if (!key || key.length > 2000) return;
        event.preventDefault();
        const selection = document.getSelection()?.toString();
        const menu = document.createElement("div");
        menu.className = "wmsplus-verdict-menu wmsplus-history-menu";
        menu.setAttribute("role", "group");
        menu.setAttribute("aria-label", "Действия со строкой истории");
        if (selection?.trim()) {
            menu.append(menuButton("Копировать", () => {
                void navigator.clipboard.writeText(selection).catch(() => document.execCommand("copy"));
                closeHistoryMenu();
            }));
        }
        menu.append(menuButton("Добавить комментарий", () => {
            closeHistoryMenu();
            openNoteDialog(key);
        }));
        showHistoryMenu(menu, event, row);
    });

    function drawRows(body) {
        if (!body) return false;
        const viewport = body.closest("wh-scroll-container") || body;
        if (!viewport.clientHeight || !viewport.clientWidth || !body.getClientRects().length
            || getComputedStyle(body).visibility !== "visible") return false;
        const table = body.parentElement;
        const headers = [...(table.tHead?.rows[0]?.cells || [])].filter((cell) => !commentCells.has(cell));
        const dateIndex = headers.findIndex((cell) => cell.classList.contains("mat-column-dt"));
        const statusIndex = headers.findIndex((cell) => cell.classList.contains("mat-column-state_id"));
        const descriptionIndex = headers.findIndex((cell) => cell.classList.contains("mat-column-state_descr"));
        const actorIdIndex = headers.findIndex((cell) => cell.classList.contains("mat-column-state_employee_id"));
        const actorNameIndex = headers.findIndex((cell) => cell.classList.contains("mat-column-state_employee_name"));
        const blockIndex = headers.findIndex((cell) => cell.classList.contains("mat-column-wh_id"));
        const existingCommentIndex = headers.findIndex((cell) => renamedHeaders.get(cell) === "Комментарий" || cell.textContent.trim() === "Комментарий");
        if ([dateIndex, statusIndex, descriptionIndex].includes(-1)) return false;
        const nativeRows = [...body.rows].filter((row) => !inserted.has(row) && row !== openComment?.row)
            .map((row) => ({
                row, date: [...row.cells].filter((cell) => !commentCells.has(cell))[dateIndex]?.textContent,
            }));
        const addComment = existingCommentIndex === -1;
        if (addComment) addCommentColumn(table, headers, nativeRows, descriptionIndex);
        for (const [index, label] of [[actorIdIndex, "ID"], [existingCommentIndex, "+"]]) {
            const heading = headers[index];
            if (heading && heading.textContent.trim() !== label) {
                if (!renamedHeaders.has(heading)) renamedHeaders.set(heading, heading.textContent.trim());
                heading.textContent = label;
            }
        }
        const firstNativeRow = nativeRows.find(({ date }) => Number.isFinite(corporateTime(date)))?.row;
        const rowHeight = firstNativeRow?.getBoundingClientRect().height || 0;
        if (previousRowHeight === rowHeight && previousRows.length === nativeRows.length
            && nativeRows.every(({ row, date }, i) => row === previousRows[i].row && date === previousRows[i].date)
            && inserted.size === events.length && [...inserted].every((row) => row.parentElement === body)) return true;
        removeRows();
        previousRows = nativeRows;
        previousRowHeight = rowHeight;

        const timedRows = nativeRows.map(({ row, date }) => ({ row, at: corporateTime(date) }))
            .filter(({ at }) => Number.isFinite(at));
        const ascending = timedRows[0]?.at < timedRows.at(-1)?.at;
        const ordered = ascending ? [...events].reverse() : events;
        let next = 0;
        const nativeCells = [...(firstNativeRow?.cells || [])].filter((cell) => !commentCells.has(cell));
        const typography = (element) => {
            if (!element) return {};
            const { fontSize, fontFamily, lineHeight } = getComputedStyle(element);
            return { fontSize, fontFamily, lineHeight };
        };
        const rowFont = typography(firstNativeRow);
        const cellFonts = nativeCells.map(typography);
        ordered.forEach((event) => {
            const { at, label, actorId, actorName, comment, warehouse, requestDetail = "" } = event;
            const incident = event.incidentType ? { ...event, shk: active.shk } : null;
            const { code, description, tone } = presentEvent(label);
            const sentRequest = label.endsWith(" · Отправлен запрос");
            while (next < timedRows.length && (ascending ? timedRows[next].at <= at : timedRows[next].at >= at)) next++;
            const row = body.insertRow(timedRows[next]?.row.sectionRowIndex ?? -1);
            row.className = firstNativeRow?.className || "";
            row.classList.remove("expandable");
            copyTableScope(firstNativeRow, row);
            row.dataset.wmsplusHistoryEvent = "true";
            eventRowKeys.set(row, JSON.stringify(["wmsplus", event.sourceAt, label, actorId, comment.slice(0, 120)]));
            if (tone) row.dataset.wmsplusHistoryTone = tone;
            Object.assign(row.style, rowFont);
            if (rowHeight) row.style.height = rowHeight + "px";
            inserted.add(row);
            headers.forEach((_, index) => {
                const cell = row.insertCell();
                cell.className = nativeCells[index]?.className || "";
                copyTableScope(nativeCells[index], cell);
                Object.assign(cell.style, cellFonts[index]);
                cell.style.whiteSpace = "nowrap";
                if (index === dateIndex) {
                    const date = document.createElement("div");
                    date.className = "date-wrapper wmsplus-history-date";
                    copyTableScope(nativeCells[index], date);
                    const mark = historyIcon("plus");
                    mark.classList.add("wmsplus-history-plus");
                    date.append(formatTimestamp(at), mark);
                    cell.append(date);
                }
                if (index === statusIndex) {
                    const pill = document.createElement("span");
                    pill.className = "highlighting wmsplus-status-pill";
                    copyTableScope(nativeCells[index], pill);
                    pill.textContent = code;
                    Object.assign(pill.style, {
                        display: "inline", padding: "2px 8px", borderRadius: "10px",
                        backgroundColor: "#e9e1ff", color: "#4b28be", fontWeight: "inherit", fontSize: "inherit",
                    });
                    cell.append(pill);
                }
                if (index === descriptionIndex) cell.textContent = description;
                if (index === actorIdIndex) cell.textContent = actorId || "—";
                if (index === actorNameIndex) cell.textContent = actorName || "—";
                if (index === blockIndex) cell.textContent = warehouse || "—";
                if (index === existingCommentIndex) putComment(cell, comment, row, sentRequest, requestDetail, incident);
                if (index === descriptionIndex && addComment) {
                    const commentCell = row.insertCell();
                    commentCell.className = cell.className;
                    copyTableScope(nativeCells[index], commentCell);
                    commentCell.classList.remove("mat-column-state_descr", "cdk-column-state_descr");
                    commentCell.classList.add("wmsplus-comment");
                    Object.assign(commentCell.style, cellFonts[index]);
                    putComment(commentCell, comment, row, sentRequest, requestDetail, incident);
                }
            });
        });
        return true;
    }

    function drawFallback() {
        fallback.replaceChildren(...events.map(({ at, label, actorId, actorName, comment, warehouse }) => {
            const { code, description, tone } = presentEvent(label);
            const item = document.createElement("li");
            if (tone) item.dataset.wmsplusHistoryTone = tone;
            const time = document.createElement("time");
            time.dateTime = new Date(at).toISOString();
            time.textContent = formatTimestamp(at);
            item.append(time, [code, description, warehouse, actorName, actorId && "ID " + actorId, comment].filter(Boolean).join(" · "));
            return item;
        }));
    }

    function showSpecial(type) {
        specialOverlay?.close();
        const url = searchPage + "?extensionHistory=1#shk=" + active.shk + "&wmsSpecial=" + incidentTypes.get(type);
        specialOverlay = globalThis.wmsPlusShowSearchOverlay(url, null, {
            id: "wmsplus-extension-special",
            clipboardWrite: true,
            onDismiss: () => { specialOverlay = null; },
        });
    }

    function drawPills() {
        const types = new Set(events.map((event) => event.incidentType));
        pills.replaceChildren(...[...incidentTypes.keys()].filter((type) => types.has(type)).map((type) => {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = type;
            button.addEventListener("click", () => showSpecial(type));
            return button;
        }));
    }

    function updateControls() {
        const hidden = !enabled || !(pills.childElementCount || status.textContent || !fallback.hidden);
        if (controls.hidden !== hidden) controls.hidden = hidden;
    }

    function clearHistory(preserveTaskStatus = false) {
        closeRequest();
        closeHistoryMenu();
        if (!preserveTaskStatus) showTaskStatus();
        specialOverlay?.close();
        specialOverlay = null;
        events = [];
        removeRows();
        removeCommentColumn();
        pills.replaceChildren();
        fallback.replaceChildren();
        fallback.hidden = true;
        status.textContent = "";
        updateControls();
    }

    function placeToggle() {
        if (!onHistoryPage() || !document.body.hasAttribute("data-wmsplus-history-access")) {
            toggleLabel.remove();
            return;
        }
        const navigation = document.querySelector("app-goods-status-navigation");
        const native = [...(navigation?.querySelectorAll("mat-checkbox") || [])]
            .find((checkbox) => checkbox.textContent.trim() === "Движение товара в таре");
        const container = navigation?.querySelector(".buttons");
        if (native && native.nextElementSibling !== toggleLabel) {
            const nativeText = native.querySelector(".mdc-label") || native;
            toggleLabel.style.fontSize = getComputedStyle(nativeText).fontSize;
            native.after(toggleLabel);
        } else if (!native && container && toggleLabel.parentElement !== container) {
            toggleLabel.style.top = "";
            container.append(toggleLabel);
        }
        const nativeBox = native?.querySelector(".mdc-checkbox__background") || native?.querySelector("input");
        if (nativeBox && toggle.isConnected) {
            const reference = nativeBox.getBoundingClientRect();
            const current = toggle.getBoundingClientRect();
            const shift = reference.top + reference.height / 2 - current.top - current.height / 2;
            if (reference.height && current.height && Math.abs(shift) > 0.5) {
                const offset = parseFloat(toggleLabel.style.top) || 0;
                toggleLabel.style.top = Math.round((offset + shift) * 2) / 2 + "px";
            }
        }
    }

    function reconcile() {
        refreshFrame = 0;
        placeToggle();
        const product = readProduct();
        if (!product && !active) return;
        const changed = product?.shk !== active?.shk || product?.historyAccess !== active?.historyAccess
            || product?.taskStatusAccess !== active?.taskStatusAccess || product?.verdictAccess !== active?.verdictAccess;
        if (changed) {
            canAddVerdict = false;
            verdictBar.hidden = true;
            closeVerdictEditor();
            noteDialog?.close();
            reopenDialog?.close();
            historyNotes = [];
            clearHistory();
            active = product;
            if (!product) {
                controls.remove();
                taskPill.remove();
                verdictBar.remove();
                return;
            }
        }
        // The corporate history grid has two rows: title and scroll viewport.
        // Keep the extension inside the title so the viewport stays in 1fr.
        if (controls.parentElement !== product.title) product.title.append(controls);
        if (taskPill.parentElement !== product.title) product.title.insertBefore(taskPill, controls);
        if (verdictBar.parentElement !== product.view) product.view.append(verdictBar);
        if (changed) loadHistory();
        if (!enabled || !product.historyAccess) return;
        const inline = drawRows(product.body);
        if (inline) renderRowNotes(product.body);
        fallback.hidden = inline || !events.length;
        updateControls();
    }

    function closeRequest() {
        if (!request) return;
        clearTimeout(request.timeout);
        request.overlay.close();
        request = null;
    }

    function loadHistory({ note, reopen } = {}) {
        if (!active || request?.note || request?.reopen) return;
        closeRequest();
        const shk = active.shk;
        const requestId = crypto.randomUUID();
        const includeHistory = enabled && active.historyAccess;
        const includeTaskStatus = active.taskStatusAccess;
        const includeVerdict = active.verdictAccess;
        if (!includeHistory && !includeTaskStatus && !includeVerdict) return;
        const url = searchPage + "?itemHistory=8#shk=" + shk + "&wmsHistory=" + requestId;
        const overlay = globalThis.wmsPlusShowSearchOverlay(url, (frame) => {
            if (request?.requestId === requestId) {
                frame.contentWindow.postMessage({
                    type: "wmsplus-history-request", requestId, shk, includeHistory, includeTaskStatus, includeVerdict,
                    note: note ? { key: note.key, text: note.text } : undefined,
                    reopen: reopen ? { taskId: reopen.taskId, updatedAt: reopen.updatedAt } : undefined,
                }, searchOrigin);
            }
        }, {
            id: "wmsplus-extension-history-auth",
            hidden: true,
            onDismiss: () => {
                if (request?.requestId !== requestId) return;
                closeRequest();
                status.textContent = "Для входа переключите «Движение товара WMS+».";
                updateControls();
            },
        });
        const timeout = setTimeout(() => {
            if (request?.requestId !== requestId) return;
            closeRequest();
            const action = note || reopen;
            if (action) {
                action.feedback.textContent = "Нет ответа от WMS+.";
                action.save.disabled = false;
                return;
            }
            status.textContent = "Не удалось загрузить WMS+. Выключите и включите движение WMS+.";
            updateControls();
        }, 15000);
        request = { requestId, shk, overlay, timeout, note, reopen };
    }

    window.addEventListener("message", (event) => {
        if (event.origin !== searchOrigin) return;
        if (verdictEditor && event.source === verdictEditor.frame.contentWindow) {
            if (verdictEditor.shk !== readProduct()?.shk) { closeVerdictEditor(); return; }
            if (event.data?.type === "wmsplus-native-verdict-ready") {
                clearTimeout(verdictEditor.timeout);
                verdictBar.removeAttribute("aria-busy");
                verdictButton.hidden = true;
                verdictEditor.frame.hidden = false;
                verdictEditor.frame.focus();
            } else if (event.data?.type === "wmsplus-verdict-menu-open") {
                showVerdictMenu(event.data);
            } else if (event.data?.type === "wmsplus-verdict-menu-close") {
                closeVerdictMenu();
            } else if (event.data?.type === "wmsplus-violation-choice-open") {
                if (violationChoiceLabels.has(event.data.choice)) showVerdictMenu(event.data, event.data.choice);
            } else if (event.data?.type === "wmsplus-violation-choice-close") {
                if (violationChoiceLabels.has(event.data.choice) && verdictMenu?.dataset.choice === event.data.choice) closeVerdictMenu();
            } else if (event.data?.type === "wmsplus-native-verdict-resize") {
                const height = event.data.height;
                if (Number.isFinite(height) && height > 0) {
                    verdictEditor.frame.style.height = Math.min(800, Math.ceil(height)) + "px";
                }
            } else if (event.data?.type === "wmsplus-native-verdict-closed") {
                closeVerdictEditor();
            } else if (event.data?.type === "wmsplus-violation-pick") {
                setCulpritPicking(true);
            } else if (event.data?.type === "wmsplus-violation-pick-close") {
                setCulpritPicking(false);
                markCulprit(null);
            } else if (event.data?.type === "wmsplus-native-verdict-saved") {
                document.dispatchEvent(new Event("wmsplus-taskbook-verdict-saved"));
                loadHistory();
            }
            return;
        }
        if (specialOverlay && event.source === specialOverlay.frame.contentWindow && event.data?.type === "wmsplus-close-special") {
            specialOverlay.close();
            specialOverlay = null;
            return;
        }
        if (!request || event.source !== request.overlay.frame.contentWindow) return;
        const message = event.data;
        if (message?.type !== "wmsplus-history-response" || message.requestId !== request.requestId
            || message.shk !== request.shk || message.shk !== readProduct()?.shk) return;
        if (request.reopen) {
            const { reopen } = request;
            closeRequest();
            if (message.reopened === true) {
                reopen.dialog.close();
                showTaskStatus("active");
                document.dispatchEvent(new Event("wmsplus-taskbook-verdict-saved"));
                loadHistory();
            } else {
                reopen.feedback.textContent = message.reopenError || "Не удалось переоткрыть задачу.";
                reopen.save.disabled = false;
            }
            return;
        }
        if (request.note) {
            const { note } = request;
            closeRequest();
            if (Array.isArray(message.notes)) {
                historyNotes = message.notes;
                note.dialog.close();
                scheduleReconcile();
            } else {
                note.feedback.textContent = message.noteError || "Не удалось сохранить комментарий.";
                note.save.disabled = false;
            }
            return;
        }
        if (Array.isArray(message.notes)) historyNotes = message.notes;
        if (message.status === "sign_in") {
            if (!enabled || !active.historyAccess) { closeRequest(); return; }
            clearTimeout(request.timeout);
            request.overlay.show();
            status.textContent = "Войдите в WMS+, чтобы загрузить историю.";
            updateControls();
            return;
        }
        if (active.taskStatusAccess) showTaskStatus(message.taskStatus, message.reopenTargets);
        canAddVerdict = active.verdictAccess && message.canAddVerdict === true;
        verdictBar.hidden = !canAddVerdict && !verdictEditor;
        if (!enabled || !active.historyAccess) {
            closeRequest();
            return;
        }
        if (!Array.isArray(message.events)) {
            closeRequest();
            status.textContent = message.status === "forbidden"
                ? "Для истории нужен доступ к «Задачам ОПП» в WMS+."
                : "Не удалось загрузить события WMS+.";
            updateControls();
            return;
        }
        events = message.events.slice(0, 100)
            .filter((entry) => typeof entry?.at === "string" && typeof entry.label === "string" && entry.label.length <= 160)
            .map(({ at, label, actor_id, actor_name, comment, warehouse, incident_type, request_detail, other_shk, media, media2 }) => ({
                at: Date.parse(at),
                sourceAt: at,
                label,
                actorId: typeof actor_id === "string" && /^\d{1,32}$/.test(actor_id) ? actor_id : "",
                actorName: historyActorName(actor_name),
                comment: typeof comment === "string" ? comment.slice(0, 2000).trim() : "",
                requestDetail: typeof request_detail === "string" ? request_detail.slice(0, 2000).trim() : "",
                warehouse: typeof warehouse === "string" ? warehouse.slice(0, 160).trim() : "",
                incidentType: incidentTypes.has(incident_type) ? incident_type : "",
                otherShk: typeof other_shk === "string" && /^\d{6,32}$/.test(other_shk) ? other_shk : "",
                attachments: [...new Set([media, media2]
                    .map((link) => typeof link === "string" && link.length <= 4096 ? requestUrl(link.trim(), "") : "")
                    .filter(Boolean))],
            }))
            .filter(({ at }) => Number.isFinite(at))
            .sort((a, b) => b.at - a.at);
        closeRequest();
        removeRows();
        status.textContent = "";
        drawPills();
        drawFallback();
        reconcile();
    });

    const preference = "wmsplusHistoryEnabled";
    toggle.addEventListener("change", () => {
        enabled = toggle.checked;
        void chrome.storage.local.set({ [preference]: enabled }).catch(console.error);
        if (!enabled) {
            clearHistory(true);
            if (taskPill.hidden || active?.verdictAccess) loadHistory();
        }
        else {
            const sameProduct = active?.shk === readProduct()?.shk;
            reconcile();
            if (sameProduct) loadHistory();
        }
    });
    const scheduleReconcile = () => {
        if (!refreshFrame && (active || onHistoryPage())) refreshFrame = requestAnimationFrame(reconcile);
    };
    async function init() {
        const saved = await chrome.storage.local.get(preference).catch(() => ({}));
        enabled = saved[preference] !== false;
        toggle.checked = enabled;
        const observer = new MutationObserver(scheduleReconcile);
        observer.observe(document.body, {
            childList: true, subtree: true, characterData: true, attributes: true,
            attributeFilter: ["class", "style", "hidden", "data-wmsplus-history-access", "data-wmsplus-task-status-access", "data-wmsplus-verdict-access"],
        });
        window.addEventListener("resize", scheduleReconcile);
        window.addEventListener("popstate", scheduleReconcile);
        reconcile();
    }
    void init();
})();
