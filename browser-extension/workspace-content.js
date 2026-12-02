(() => {
    const tasksUrl = "https://mevukolov.github.io/WMSplus/tasks.html?wmsEmbed=opp";
    let activeWorkspace;
    let menuSection;
    let pendingFrame = 0;

    function syncSelection() {
        const button = menuSection?.querySelector("button");
        if (!button) return;
        if (activeWorkspace) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
    }

    function closeWorkspace(restoreFocus = false) {
        if (!activeWorkspace) return;
        const { area, panel } = activeWorkspace;
        activeWorkspace = null;
        panel.remove();
        area.removeAttribute("data-wmsplus-workspace-active");
        syncSelection();
        if (restoreFocus) document.querySelector("app-top-menu .logo-btn")?.focus({ preventScroll: true });
    }

    function closeNativeMenu() {
        const drawer = document.querySelector("mat-sidenav.mat-drawer-opened");
        if (!drawer) return;
        const closeControl = drawer.parentElement.querySelector(".mat-drawer-backdrop.mat-drawer-shown")
            || document.querySelector("app-top-menu .logo-btn");
        closeControl?.click();
    }

    function openTasks() {
        const area = document.querySelector("mat-sidenav-content");
        if (!area) return;
        if (activeWorkspace?.area === area) {
            closeNativeMenu();
            return;
        }
        closeWorkspace();

        const panel = document.createElement("section");
        panel.className = "wmsplus-opp-workspace";
        panel.setAttribute("aria-label", "Задачи ОПП");
        const toolbar = document.createElement("div");
        toolbar.className = "wmsplus-opp-toolbar";
        const back = document.createElement("button");
        back.type = "button";
        back.textContent = "← К штатной странице";
        back.addEventListener("click", () => closeWorkspace(true));
        toolbar.append(back);

        const frame = document.createElement("iframe");
        frame.title = "Задачи ОПП";
        frame.referrerPolicy = "no-referrer";
        frame.sandbox.value = "allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";
        frame.allow = "clipboard-write";
        frame.src = tasksUrl;
        panel.append(toolbar, frame);
        activeWorkspace = { area, panel, address: location.href };
        area.setAttribute("data-wmsplus-workspace-active", "");
        area.append(panel);
        syncSelection();
        closeNativeMenu();
    }

    function placeMenu() {
        const accordion = document.querySelector("wh-app-menu mat-accordion");
        if (!accordion || menuSection?.parentElement === accordion) return;
        const section = document.createElement("details");
        section.className = "wmsplus-menu-section";
        section.open = Boolean(menuSection?.open);
        const title = document.createElement("summary");
        title.textContent = "WMS+";
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Задачи ОПП";
        button.addEventListener("click", openTasks);
        section.append(title, button);
        menuSection = section;
        accordion.prepend(section);
        syncSelection();
    }

    function reconcile() {
        pendingFrame = 0;
        if (activeWorkspace && (!activeWorkspace.panel.isConnected || activeWorkspace.address !== location.href)) closeWorkspace();
        placeMenu();
    }

    function scheduleReconcile() {
        if (!pendingFrame) pendingFrame = requestAnimationFrame(reconcile);
    }

    document.addEventListener("click", (event) => {
        if (!activeWorkspace || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
            || !(event.target instanceof Element)) return;
        const link = event.target.closest("wh-app-menu a[href], wh-app-menu .logout-btn");
        if (link && link.target !== "_blank") closeWorkspace();
    }, true);
    window.addEventListener("popstate", scheduleReconcile);
    window.addEventListener("hashchange", scheduleReconcile);
    new MutationObserver(scheduleReconcile).observe(document.body, { childList: true, subtree: true });
    reconcile();
})();
