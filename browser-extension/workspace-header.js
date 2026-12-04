const createWmsplusHeaderMenu = (onAction) => {
    const iconNamespace = "http://www.w3.org/2000/svg";
    const buttons = [
        ["taskbook", "Задачник", [["rect", { x: 5, y: 4, width: 14, height: 16, rx: 2 }], ["path", { d: "M9 9h6m-6 4h6m-6 4h4" }]]],
        ["notifications", "Уведомления", [["path", { d: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" }], ["path", { d: "M13.73 21a2 2 0 0 1-3.46 0" }]]],
        ["feed", "Лента без ШК", [["path", { d: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" }]]],
        ["shift", "Пульс смены", [["path", { d: "M18 20V10M12 20V4M6 20v-6" }]]],
        ["profile", "Профиль", [["path", { d: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" }], ["circle", { cx: 12, cy: 7, r: 4 }]]],
        ["home", "WMS+", [["path", { d: "M3 10.5 12 3l9 7.5M5 9.5V21h14V9.5" }]]],
        ["logout", "Выход", [["path", { d: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" }]]],
    ];

    function icon(shapes) {
        const svg = document.createElementNS(iconNamespace, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.setAttribute("aria-hidden", "true");
        for (const [tag, attributes] of shapes) {
            const element = document.createElementNS(iconNamespace, tag);
            for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
            svg.append(element);
        }
        return svg;
    }

    function ripple(button, event) {
        const bounds = button.getBoundingClientRect();
        const size = Math.max(bounds.width, bounds.height) * 1.6;
        const centerX = event.detail ? event.clientX - bounds.left : bounds.width / 2;
        const centerY = event.detail ? event.clientY - bounds.top : bounds.height / 2;
        const mark = document.createElement("span");
        mark.className = "wmsplus-header-ripple";
        mark.style.width = mark.style.height = size + "px";
        mark.style.left = (centerX - size / 2) + "px";
        mark.style.top = (centerY - size / 2) + "px";
        button.append(mark);
        setTimeout(() => mark.remove(), 650);
    }

    const element = document.createElement("div");
    element.className = "wmsplus-header-menu";
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "wmsplus-header-trigger";
    trigger.setAttribute("aria-label", "Меню WMS+");
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", "wmsplus-header-strip");
    trigger.disabled = true;
    trigger.append(icon([5, 12, 19].map((cy) => ["circle", { cx: 12, cy, r: 1.4, fill: "currentColor", stroke: "none" }])));

    const strip = document.createElement("div");
    strip.id = "wmsplus-header-strip";
    strip.className = "wmsplus-header-strip";
    strip.setAttribute("role", "menu");
    strip.setAttribute("aria-label", "Меню WMS+");
    strip.setAttribute("aria-hidden", "true");
    strip.inert = true;
    element.append(trigger, strip);

    function open() {
        trigger.setAttribute("aria-expanded", "true");
        strip.setAttribute("aria-hidden", "false");
        strip.inert = false;
        strip.classList.remove("is-closing");
        strip.classList.add("is-open");
    }

    function close(restoreFocus = false) {
        if (!strip.classList.contains("is-open")) return;
        if (restoreFocus) trigger.focus({ preventScroll: true });
        trigger.setAttribute("aria-expanded", "false");
        strip.setAttribute("aria-hidden", "true");
        strip.inert = true;
        strip.classList.remove("is-open");
        strip.classList.add("is-closing");
    }

    let notificationItem;
    const items = buttons.map(([action, label, shapes]) => {
        const item = document.createElement(action === "home" ? "a" : "button");
        if (action === "home") {
            item.href = "https://mevukolov.github.io/WMSplus/index.html";
            item.target = "_blank";
            item.rel = "noopener noreferrer";
        } else {
            item.type = "button";
        }
        if (action === "notifications") notificationItem = item;
        item.className = "wmsplus-header-item";
        if (action === "logout") item.classList.add("is-danger");
        item.setAttribute("role", "menuitem");
        item.setAttribute("aria-label", label);
        item.dataset.label = label;
        item.append(icon(shapes));
        item.addEventListener("click", (event) => {
            ripple(item, event);
            close(true);
            if (action !== "home") onAction(action);
        });
        strip.append(item);
        return item;
    });

    trigger.addEventListener("click", (event) => {
        ripple(trigger, event);
        if (strip.classList.contains("is-open")) close();
        else open();
    });
    trigger.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        open();
        items.filter((item) => !item.hidden).at(event.key === "ArrowDown" ? 0 : -1).focus();
    });
    element.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && strip.classList.contains("is-open")) {
            event.preventDefault();
            event.stopPropagation();
            close(true);
        }
        if (!strip.contains(event.target)) return;
        const available = items.filter((item) => !item.hidden);
        const index = available.indexOf(event.target);
        const indices = {
            ArrowDown: (index + 1) % available.length,
            ArrowUp: (index + available.length - 1) % available.length,
            Home: 0,
            End: available.length - 1,
        };
        if (!Object.hasOwn(indices, event.key)) return;
        event.preventDefault();
        available[indices[event.key]].focus();
    });

    return {
        element,
        close,
        setReady(ready) {
            if (!ready) close();
            trigger.disabled = !ready;
        },
        setDrawerAccess(isAllowed) {
            items.slice(0, 4).forEach((item, index) => item.toggleAttribute("hidden", !isAllowed(buttons[index][0])));
        },
        setAlert(hasAlert) { notificationItem.classList.toggle("has-alert", hasAlert); },
    };
};
