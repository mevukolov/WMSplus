(() => {
    const tasksPage = { url: "https://mevukolov.github.io/WMSplus/tasks-wms.html?headerMenu=1", title: "Задачи ОПП" };
    const workspaceOrigin = new URL(tasksPage.url).origin;
    const replacedHeader = "data-wmsplus-header-replaced";
    let activeWorkspace;
    let menu;
    let pendingFrame = 0;

    function syncSelection() {
        if (!menu) return;
        menu.item.classList.toggle("mdc-list-item--activated", Boolean(activeWorkspace));
        if (activeWorkspace) menu.item.setAttribute("aria-current", "page");
        else menu.item.removeAttribute("aria-current");
    }

    function restoreWorkspaceHeader(workspace) {
        const mount = workspace.headerMount;
        if (!mount) return;
        mount.nativeTitle?.removeAttribute(replacedHeader);
        mount.nativeExit?.removeAttribute(replacedHeader);
        mount.title?.remove();
        workspace.headerMenu.close();
        workspace.headerMenu.element.remove();
        workspace.headerMount = null;
    }

    function syncWorkspaceHeader() {
        if (!activeWorkspace) return;
        const topbar = document.querySelector("app-top-menu");
        const nativeTitle = topbar?.querySelector(":scope > .container.middle:not(.wmsplus-header-title)");
        const exit = topbar?.querySelector(":scope > button.auth-btn");
        const nativeExit = exit?.querySelector("mat-icon")?.textContent.trim() === "exit_to_app" ? exit : null;
        const workspace = activeWorkspace;
        const mount = workspace.headerMount;
        if (mount?.nativeTitle === nativeTitle && mount?.nativeExit === nativeExit
            && (!nativeTitle || mount.title.isConnected) && (!nativeExit || workspace.headerMenu.element.isConnected)) return;
        restoreWorkspaceHeader(workspace);
        if (!topbar) return;

        const title = nativeTitle?.cloneNode(false);
        if (title) {
            title.removeAttribute("id");
            title.classList.add("wmsplus-header-title");
            title.textContent = workspace.page.title;
            nativeTitle.after(title);
            nativeTitle.setAttribute(replacedHeader, "");
        }
        if (nativeExit) {
            nativeExit.after(workspace.headerMenu.element);
            nativeExit.setAttribute(replacedHeader, "");
        }
        workspace.headerMount = { nativeTitle, nativeExit, title };
    }

    function closeWorkspace() {
        if (!activeWorkspace) return;
        const { area, panel } = activeWorkspace;
        restoreWorkspaceHeader(activeWorkspace);
        activeWorkspace = null;
        panel.remove();
        area.removeAttribute("data-wmsplus-workspace-active");
        syncSelection();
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
        panel.setAttribute("aria-label", tasksPage.title);

        const frame = document.createElement("iframe");
        frame.title = tasksPage.title;
        frame.referrerPolicy = "no-referrer";
        frame.sandbox.value = "allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";
        frame.allow = "clipboard-write";
        frame.src = tasksPage.url;
        const headerMenu = createWmsplusHeaderMenu((action) => {
            frame.contentWindow?.postMessage({ type: "wmsplus-opp-menu-action", action }, workspaceOrigin);
        });
        const workspace = { area, panel, frame, headerMenu, page: tasksPage, address: location.href };
        frame.addEventListener("load", () => {
            if (workspace !== activeWorkspace) return;
            headerMenu.setReady(false);
            headerMenu.setAlert(false);
            frame.contentWindow?.postMessage({ type: "wmsplus-opp-menu-connect" }, workspaceOrigin);
        });
        panel.append(frame);
        activeWorkspace = workspace;
        area.setAttribute("data-wmsplus-workspace-active", "");
        area.append(panel);
        syncSelection();
        syncWorkspaceHeader();
        closeNativeMenu();
    }

    function setMenuExpanded(expanded) {
        const { panel, header, wrapper } = menu;
        panel.classList.toggle("mat-expanded", expanded);
        panel.classList.toggle("mat-expansion-panel-spacing", expanded);
        header.classList.toggle("mat-expanded", expanded);
        header.setAttribute("aria-expanded", String(expanded));
        wrapper.toggleAttribute("inert", !expanded);
    }

    const nativeMenuObserver = new MutationObserver((changes) => {
        if (changes.some(({ target }) => target.matches("mat-expansion-panel-header[aria-expanded=true]")
            && !menu.section.contains(target))) setMenuExpanded(false);
    });

    function placeMenu() {
        const accordion = document.querySelector("wh-app-menu mat-accordion");
        if (!accordion || menu?.section.parentElement === accordion) return;
        const template = accordion.querySelector(
            ":scope > .wh-menu-section-panel:not(.wmsplus-menu-section):has(mat-nav-list a[mat-list-item] .mat-mdc-list-item-title)"
        );
        if (!template) return;

        // Keep the native classes and style scoping attributes so the current WMS theme styles this item.
        const section = template.cloneNode();
        const panel = template.querySelector("mat-expansion-panel").cloneNode(true);
        const header = panel.querySelector("mat-expansion-panel-header");
        const icon = header.querySelector("mat-panel-title mat-icon");
        const title = header.querySelector("mat-panel-description");
        const wrapper = panel.querySelector(".mat-expansion-panel-content-wrapper");
        const content = wrapper?.querySelector(".mat-expansion-panel-content");
        const list = content?.querySelector("mat-nav-list");
        const itemTitle = list?.querySelector("a[mat-list-item] .mat-mdc-list-item-title");
        const item = itemTitle?.closest("a");
        if (!icon || !title || !item) return;

        section.classList.add("wmsplus-menu-section");
        // The native panel enables these transitions after its first render.
        panel.classList.add("mat-expansion-panel-animations-enabled");
        header.id = "wmsplus-menu-header";
        header.classList.remove("cdk-focused", "cdk-keyboard-focused", "cdk-mouse-focused", "cdk-program-focused", "cdk-touch-focused");
        header.setAttribute("aria-controls", "wmsplus-menu-content");
        content.id = "wmsplus-menu-content";
        content.setAttribute("aria-labelledby", header.id);
        icon.textContent = "assignment";
        title.textContent = "WMS+";
        itemTitle.textContent = tasksPage.title;
        item.classList.remove("active", "mdc-list-item--activated");
        item.removeAttribute("target");
        item.removeAttribute("title");
        item.href = tasksPage.url;
        item.querySelector(".mat-mdc-list-item-unscoped-content")?.replaceChildren();
        list.replaceChildren(item);
        section.append(panel);

        const expanded = menu?.header.getAttribute("aria-expanded") === "true";
        menu = { section, panel, header, wrapper, item };
        setMenuExpanded(expanded);
        header.addEventListener("click", () => {
            const opening = header.getAttribute("aria-expanded") === "false";
            if (opening) accordion.querySelector("mat-expansion-panel-header[aria-expanded=true]")?.click();
            setMenuExpanded(opening);
        });
        header.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            if (!event.repeat) header.click();
        });
        header.addEventListener("focus", () => {
            header.classList.toggle("cdk-keyboard-focused", header.matches(":focus-visible"));
        });
        header.addEventListener("blur", () => header.classList.remove("cdk-keyboard-focused"));
        item.addEventListener("click", (event) => {
            event.preventDefault();
            openTasks();
        });
        accordion.prepend(section);
        nativeMenuObserver.disconnect();
        nativeMenuObserver.observe(accordion, { attributes: true, attributeFilter: ["aria-expanded"], subtree: true });
        syncSelection();
    }

    function reconcile() {
        pendingFrame = 0;
        if (activeWorkspace && (!activeWorkspace.panel.isConnected || activeWorkspace.address !== location.href)) closeWorkspace();
        placeMenu();
        syncWorkspaceHeader();
    }

    function scheduleReconcile() {
        if (!pendingFrame) pendingFrame = requestAnimationFrame(reconcile);
    }

    document.addEventListener("click", (event) => {
        if (!activeWorkspace || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
            || !(event.target instanceof Element)) return;
        const link = event.target.closest("wh-app-menu a[href], wh-app-menu .logout-btn");
        if (link && !menu?.section.contains(link) && link.target !== "_blank") closeWorkspace();
    }, true);
    document.addEventListener("pointerdown", (event) => {
        const headerMenu = activeWorkspace?.headerMenu;
        if (headerMenu && event.target instanceof Node && !headerMenu.element.contains(event.target)) headerMenu.close();
    }, true);
    window.addEventListener("message", (event) => {
        const workspace = activeWorkspace;
        if (!workspace || event.origin !== workspaceOrigin || event.source !== workspace.frame.contentWindow) return;
        if (event.data?.type === "wmsplus-opp-menu-state") {
            workspace.headerMenu.setReady(true);
            workspace.headerMenu.setAlert(event.data.hasAlert === true);
        }
        if (event.data?.type === "wmsplus-opp-menu-dismiss") workspace.headerMenu.close();
    });
    window.addEventListener("popstate", scheduleReconcile);
    window.addEventListener("hashchange", scheduleReconcile);
    new MutationObserver(scheduleReconcile).observe(document.body, { childList: true, subtree: true });
    reconcile();
})();
