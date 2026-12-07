globalThis.wmsPlusInstallProductNoShk = function (authFrame, authOrigin) {
    const photoBase = "https://bgphllmzmlwurfnbagho.supabase.co/storage/v1/object/public/intake-photos/";
    const timeFormat = new Intl.DateTimeFormat("ru-RU", {
        timeZone: "Europe/Moscow", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    });
    const panel = document.createElement("section");
    panel.className = "wmsplus-no-shk-feed";
    panel.setAttribute("aria-label", "Лента Без ШК");
    const heading = document.createElement("h3");
    heading.textContent = "Лента Без ШК";
    const results = document.createElement("div");
    results.className = "wmsplus-no-shk-results";
    results.setAttribute("aria-live", "polite");
    panel.append(heading, results);

    let active;
    let timeout;
    let animationFrame;
    let detail;

    function closeCard() {
        if (!detail) return;
        const { frame, trigger, timeout } = detail;
        detail = null;
        clearTimeout(timeout);
        frame.remove();
        trigger.focus({ preventScroll: true });
    }

    function openCard(id, trigger) {
        const product = readProduct();
        if (!product || !active || active.key !== product.key) return;
        closeCard();
        const frame = document.createElement("iframe");
        frame.className = "wmsplus-opp-drawer";
        frame.title = "Карточка товара без ШК";
        frame.referrerPolicy = "no-referrer";
        frame.sandbox.value = "allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";
        frame.src = authOrigin + "/WMSplus/tasks-wms.html?headerMenu=19&drawer=feed&feedItem=" + encodeURIComponent(id);
        frame.hidden = true;
        detail = { frame, trigger, key: product.key, timeout: setTimeout(closeCard, 15000) };
        document.body.append(frame);
    }

    function readProduct() {
        if (!document.body.hasAttribute("data-wmsplus-no-shk-feed-access") || !/^\/goods\/status\/?$/.test(location.pathname)
            || document.querySelector("mat-sidenav-content[data-wmsplus-workspace-active]")) return null;
        const card = document.querySelector("app-goods-card .goods-info-card");
        const shk = card?.querySelector("app-goods-title")?.textContent.match(/Идентификатор товара\s+(\d+)/)?.[1];
        const routeShk = new URLSearchParams(location.search).get("id");
        if (!shk || (routeShk && shk !== routeShk)) return null;
        const list = card.querySelector("mat-card-content mat-list");
        if (!list) return null;
        const fields = new Map([...list.querySelectorAll("mat-list-item")].map((row) => [
            row.querySelector(".title")?.textContent.trim(),
            row.querySelector(".value")?.textContent.trim(),
        ]));
        const nm = fields.get("Номенклатура")?.replace(/\s/g, "");
        if (!nm || !/^\d{1,16}$/.test(nm)) return null;
        const brand = (fields.get("Бренд") || "").slice(0, 160);
        const subject = (fields.get("Предмет") || "").split(/\s*\/\s*/)[0].slice(0, 160);
        return { list, nm, brand, subject, key: JSON.stringify([shk, nm, brand, subject]) };
    }

    function cardFor(row, nm) {
        const card = document.createElement("button");
        card.type = "button";
        card.disabled = typeof row.id !== "string" || !/^[0-9a-f-]{36}$/i.test(row.id);
        card.className = "wmsplus-no-shk-match";
        card.addEventListener("click", () => openCard(row.id, card));
        const exact = row.exact_nm === true && String(row.candidate_nm) === nm;
        if (exact) card.classList.add("is-exact");

        if (typeof row.photo_path === "string" && row.photo_path) {
            const parts = row.photo_path.split("/");
            if (parts.every((part) => part && part !== "." && part !== "..")) {
                const photo = document.createElement("img");
                photo.src = photoBase + parts.map(encodeURIComponent).join("/");
                photo.alt = "";
                photo.loading = "lazy";
                photo.addEventListener("error", () => photo.remove(), { once: true });
                card.append(photo);
            }
        }

        const description = document.createElement("span");
        description.className = "wmsplus-no-shk-description";
        const title = document.createElement("strong");
        title.textContent = row.item_text || row.item_type || "Товар без ШК";
        description.append(title);
        const timestamp = new Date(row.created_at);
        const date = row.created_at && Number.isFinite(timestamp.getTime()) ? timeFormat.format(timestamp) : "";
        const details = [row.area, date].filter(Boolean).join(" · ");
        if (details) {
            const meta = document.createElement("span");
            meta.className = "wmsplus-no-shk-meta";
            meta.textContent = details;
            description.append(meta);
        }
        const reason = document.createElement("span");
        reason.className = "wmsplus-no-shk-reason";
        reason.textContent = exact ? "Точное совпадение · НМ " + nm
            : row.candidate_nm ? "Похожий товар · НМ " + row.candidate_nm
                : "Похожий предмет";
        description.append(reason);
        card.append(description);
        return card;
    }

    function showError() {
        results.textContent = "Не удалось загрузить ленту. ";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "Повторить";
        retry.addEventListener("click", () => {
            active = null;
            reconcile();
        });
        results.append(retry);
    }

    function reconcile() {
        const product = readProduct();
        if (detail && detail.key !== product?.key) closeCard();
        if (!product) {
            clearTimeout(timeout);
            active = null;
            panel.remove();
            return;
        }
        if (product.list.nextElementSibling !== panel) product.list.after(panel);
        if (product.key === active?.key) return;
        clearTimeout(timeout);
        const requestId = crypto.randomUUID();
        active = { key: product.key, requestId };
        results.scrollLeft = 0;
        results.textContent = "Подбираем товары…";
        authFrame.contentWindow?.postMessage({
            type: "wmsplus-product-no-shk-request", requestId,
            nm: product.nm, brand: product.brand, subject: product.subject,
        }, authOrigin);
        timeout = setTimeout(() => {
            active.requestId = null;
            showError();
        }, 12000);
    }

    window.addEventListener("message", (event) => {
        if (event.origin === authOrigin && detail && event.source === detail.frame.contentWindow) {
            if (event.data?.type === "wmsplus-opp-drawer-closed") closeCard();
            if (event.data?.type === "wmsplus-opp-menu-state") {
                clearTimeout(detail.timeout);
                detail.frame.hidden = false;
                detail.frame.focus();
            }
            return;
        }
        if (event.origin !== authOrigin || event.source !== authFrame.contentWindow) return;
        const message = event.data;
        const product = readProduct();
        if (message?.type !== "wmsplus-product-no-shk-response" || !product || !active
            || product.key !== active.key || message.requestId !== active.requestId) return;
        clearTimeout(timeout);
        active.requestId = null;
        if (!Array.isArray(message.rows)) {
            showError();
            return;
        }
        const cards = message.rows.filter((row) => row && typeof row === "object").slice(0, 12)
            .map((row) => cardFor(row, product.nm));
        if (cards.length) results.replaceChildren(...cards);
        else results.textContent = "Подходящих товаров в ленте пока нет.";
    });

    function scheduleReconcile() {
        if (animationFrame) return;
        animationFrame = requestAnimationFrame(() => { animationFrame = 0; reconcile(); });
    }

    new MutationObserver(scheduleReconcile).observe(document.body, {
        childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ["data-wmsplus-no-shk-feed-access", "data-wmsplus-workspace-active"],
    });
    window.navigation?.addEventListener("currententrychange", scheduleReconcile);
    window.addEventListener("popstate", scheduleReconcile);
    authFrame.addEventListener("load", () => {
        active = null;
        scheduleReconcile();
    });
    reconcile();
};
