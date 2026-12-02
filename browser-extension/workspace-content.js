(() => {
    const tasksPage = { url: "https://mevukolov.github.io/WMSplus/tasks-wms.html?headerMenu=1", title: "Задачи ОПП" };
    const workspaceOrigin = new URL(tasksPage.url).origin;
    const replacedHeader = "data-wmsplus-header-replaced";
    let activeWorkspace;
    let menu;
    let pendingFrame = 0;
    let signedIn = false;
    let reportedAccess;
    let canUseTasks = false;
    let signingOut = false;
    let logoutTimer;
    let nativeLogout;
    let headerMount;
    let pendingProfileId;
    const auth = globalThis.wmsPlusShowSearchOverlay(
        workspaceOrigin + "/WMSplus/search_login.html?workspace=profile#wmsPage=corporate-profile",
        () => {
            sendAuth("wmsplus-profile-connect");
            if (pendingProfileId) sendAuth("wmsplus-profile-fill", { id: pendingProfileId });
        },
        { id: "wmsplus-profile-login", hidden: true, keepAlive: true }
    );

    function sendAuth(type, data = {}) {
        auth.frame.contentWindow?.postMessage({ type, ...data }, workspaceOrigin);
    }

    function getNativeExit() {
        const exit = document.querySelector("app-top-menu > button.auth-btn");
        return exit?.querySelector("mat-icon")?.textContent.trim() === "exit_to_app" ? exit : null;
    }

    function setAccess(allowed, tasks = false) {
        signedIn = allowed;
        canUseTasks = allowed && tasks;
        document.body.toggleAttribute("data-wmsplus-signed-in", canUseTasks);
        if (reportedAccess !== allowed) {
            reportedAccess = allowed;
            void chrome.runtime.sendMessage({ type: "wmsplus-session-visibility", active: allowed }).catch(() => {});
        }
        headerMenu.setReady(allowed);
        headerMenu.setTaskAccess(canUseTasks);
        if (!canUseTasks) {
            closeWorkspace();
            nativeMenuObserver.disconnect();
            menu?.section.remove();
            menu = null;
        }
        if (!allowed) document.getElementById("wmsplus-extension-search")?.remove();
        reconcile();
    }

    function signOut(button) {
        if (signingOut || !button) return;
        signingOut = true;
        nativeLogout = button;
        setAccess(false);
        sendAuth("wmsplus-profile-logout");
        logoutTimer = setTimeout(() => finishLogout(false), 12000);
    }

    function finishLogout(ok) {
        if (!signingOut) return;
        clearTimeout(logoutTimer);
        signingOut = false;
        const button = nativeLogout;
        nativeLogout = null;
        if (!ok) {
            window.alert("Не удалось выйти из WMS+. Попробуйте ещё раз.");
            sendAuth("wmsplus-profile-connect");
            return;
        }
        (button?.isConnected ? button : getNativeExit())?.click();
    }

    const headerMenu = createWmsplusHeaderMenu((action) => {
        if (action === "logout") {
            if (window.confirm("Выйти из WMS и WMS+?")) signOut(getNativeExit());
        } else if (canUseTasks) openTasks(action);
    });

    function placeProfileLogin() {
        const profile = /^\/profile\/employee-profile\/?$/.test(location.pathname)
            ? document.querySelector("app-employee-profile") : null;
        const actions = profile?.querySelector(".sections");
        const button = actions?.querySelector(".wmsplus-profile-login");
        if (signedIn || signingOut || !getNativeExit()) { button?.remove(); return; }
        const template = actions?.querySelector("button");
        if (!template || button) return;
        const login = document.createElement("button");
        login.type = "button";
        login.className = "mdc-button mat-mdc-button-base mat-mdc-button mat-unthemed wmsplus-profile-login";
        for (const name of template.getAttributeNames()) {
            if (name.startsWith("_ngcontent-")) login.setAttribute(name, "");
        }
        const ripple = document.createElement("span");
        ripple.className = "mat-mdc-button-persistent-ripple mdc-button__ripple";
        const label = document.createElement("span");
        label.className = "mdc-button__label";
        label.textContent = "Авторизоваться WMS+";
        login.append(ripple, label);
        login.addEventListener("click", () => {
            const id = profile.querySelector(".employee-id")?.textContent.trim().match(/^EID:\s*(\d{1,20})$/)?.[1];
            if (!id) return;
            pendingProfileId = id;
            auth.show();
            sendAuth("wmsplus-profile-fill", { id });
        });
        actions.append(login);
    }

    function syncSelection() {
        if (!menu) return;
        menu.item.classList.toggle("mdc-list-item--activated", Boolean(activeWorkspace));
        if (activeWorkspace) menu.item.setAttribute("aria-current", "page");
        else menu.item.removeAttribute("aria-current");
    }

    function restoreWorkspaceHeader() {
        const mount = headerMount;
        if (!mount) return;
        mount.nativeTitle?.removeAttribute(replacedHeader);
        mount.nativeExit?.removeAttribute(replacedHeader);
        mount.title?.remove();
        headerMenu.close();
        headerMenu.element.remove();
        headerMount = null;
    }

    function syncWorkspaceHeader() {
        const topbar = document.querySelector("app-top-menu");
        const nativeTitle = activeWorkspace && topbar?.querySelector(":scope > .container.middle:not(.wmsplus-header-title)");
        const nativeExit = signedIn && getNativeExit();
        const mount = headerMount;
        if (mount?.nativeTitle === nativeTitle && mount?.nativeExit === nativeExit
            && (!nativeTitle || mount.title.isConnected) && (!nativeExit || headerMenu.element.isConnected)) return;
        restoreWorkspaceHeader();
        if (!nativeTitle && !nativeExit) return;

        const title = nativeTitle ? nativeTitle.cloneNode(false) : null;
        if (title) {
            title.removeAttribute("id");
            title.classList.add("wmsplus-header-title");
            title.textContent = activeWorkspace.page.title;
            nativeTitle.after(title);
            nativeTitle.setAttribute(replacedHeader, "");
        }
        if (nativeExit) {
            nativeExit.after(headerMenu.element);
            nativeExit.setAttribute(replacedHeader, "");
        }
        headerMount = { nativeTitle, nativeExit, title };
    }

    function closeWorkspace() {
        if (!activeWorkspace) return;
        const { area, panel } = activeWorkspace;
        activeWorkspace = null;
        panel.remove();
        area.removeAttribute("data-wmsplus-workspace-active");
        syncSelection();
        headerMenu.setAlert(false);
        syncWorkspaceHeader();
    }

    function closeNativeMenu() {
        const drawer = document.querySelector("mat-sidenav.mat-drawer-opened");
        if (!drawer) return;
        const closeControl = drawer.parentElement.querySelector(".mat-drawer-backdrop.mat-drawer-shown")
            || document.querySelector("app-top-menu .logo-btn");
        closeControl?.click();
    }

    function openTasks(action) {
        if (!canUseTasks) return;
        const area = document.querySelector("mat-sidenav-content");
        if (!area) return;
        if (activeWorkspace?.area === area) {
            if (action) dispatchAction(activeWorkspace, action);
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
        const workspace = { area, panel, frame, action, page: tasksPage, address: location.href };
        frame.addEventListener("load", () => {
            if (workspace !== activeWorkspace) return;
            workspace.ready = false;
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

    function dispatchAction(workspace, action) {
        workspace.action = action;
        if (!workspace.ready) return;
        workspace.frame.contentWindow?.postMessage({ type: "wmsplus-opp-menu-action", action }, workspaceOrigin);
        workspace.action = null;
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
        placeProfileLogin();
        if (canUseTasks && getNativeExit()) placeMenu();
        syncWorkspaceHeader();
    }

    function scheduleReconcile() {
        if (!pendingFrame) pendingFrame = requestAnimationFrame(reconcile);
    }

    document.addEventListener("click", (event) => {
        if (signedIn && event.target instanceof Element) {
            const button = event.target.closest("button.auth-btn, wh-app-menu .logout-btn");
            if (button && (button === getNativeExit() || button.matches(".logout-btn"))) {
                event.preventDefault();
                event.stopImmediatePropagation();
                signOut(button);
                return;
            }
        }
        if (!activeWorkspace || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
            || !(event.target instanceof Element)) return;
        const link = event.target.closest("wh-app-menu a[href], wh-app-menu .logout-btn");
        if (link && !menu?.section.contains(link) && link.target !== "_blank") closeWorkspace();
    }, true);
    document.addEventListener("pointerdown", (event) => {
        if (event.target instanceof Node && !headerMenu.element.contains(event.target)) headerMenu.close();
    }, true);
    window.addEventListener("message", (event) => {
        if (event.origin !== workspaceOrigin) return;
        if (event.source === auth.frame.contentWindow) {
            if (event.data?.type === "wmsplus-profile-session" && !signingOut) {
                const allowed = event.data.signedIn === true && Boolean(getNativeExit());
                if (allowed) auth.hide();
                setAccess(allowed, event.data.canUseTasks === true);
            }
            if (event.data?.type === "wmsplus-profile-logout-result") finishLogout(event.data.ok === true);
            return;
        }
        const workspace = activeWorkspace;
        if (!workspace || event.source !== workspace.frame.contentWindow) return;
        if (event.data?.type === "wmsplus-opp-menu-state") {
            workspace.ready = true;
            headerMenu.setAlert(event.data.hasAlert === true);
            if (workspace.action) dispatchAction(workspace, workspace.action);
        }
        if (event.data?.type === "wmsplus-opp-menu-dismiss") headerMenu.close();
    });
    window.addEventListener("popstate", scheduleReconcile);
    window.addEventListener("hashchange", scheduleReconcile);
    new MutationObserver(scheduleReconcile).observe(document.body, { childList: true, subtree: true });
    reconcile();
})();
