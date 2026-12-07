(() => {
    const tasksPage = { url: "https://mevukolov.github.io/WMSplus/tasks-wms.html?headerMenu=18", title: "Задачи ОПП", permission: "wms_ext_tasks", group: "WMS+", linkClass: "wmsplus-tasks-link" };
    const workspaceOrigin = new URL(tasksPage.url).origin;
    const rolesPage = {
        url: workspaceOrigin + "/WMSplus/access-manager-wms.html?v=3",
        title: "Роли доступа WMS+", permission: "wms_ext_roles", group: "Настройки", linkClass: "wmsplus-roles-link",
    };
    const generatorPage = {
        url: workspaceOrigin + "/WMSplus/shk-generator-wms.html?v=1",
        title: "Генератор ШК", permission: "wms_ext_shk_generator", group: "Информация", linkClass: "wmsplus-generator-link",
    };
    const menuPages = [tasksPage, rolesPage, generatorPage];
    const drawerAccess = { taskbook: "wms_ext_tasks", notifications: "wms_ext_notifications", feed: "wms_ext_feed", shift: "wms_ext_shift" };
    const replacedHeader = "data-wmsplus-header-replaced";
    let activeWorkspace;
    let activeDrawer;
    const taskbookKey = "wmsplus-taskbook-open";
    let taskbookNavigation;
    const customGroups = new Map();
    const groupTemplates = new Map();
    let searchAccordion;
    let observedAccordion;
    let previousMenuQuery = "";
    let pendingFrame = 0;
    let signedIn = false;
    let reportedAccess;
    let canUseTasks = false;
    let access = new Set();
    let signingOut = false;
    let logoutTimer;
    let nativeLogout;
    let headerMount;
    let pendingProfileId;
    const auth = globalThis.wmsPlusShowSearchOverlay(
        workspaceOrigin + "/WMSplus/search_login.html?workspace=profile&roles=5#wmsPage=corporate-profile",
        () => {
            sendAuth("wmsplus-profile-connect");
            if (pendingProfileId) sendAuth("wmsplus-profile-fill", { id: pendingProfileId });
        },
        { id: "wmsplus-profile-login", hidden: true, keepAlive: true }
    );
    globalThis.wmsPlusInstallProductNoShk(auth.frame, workspaceOrigin);

    function sendAuth(type, data = {}) {
        auth.frame.contentWindow?.postMessage({ type, ...data }, workspaceOrigin);
    }

    function getNativeExit() {
        const exit = document.querySelector("app-top-menu > button.auth-btn");
        return exit?.querySelector("mat-icon")?.textContent.trim() === "exit_to_app" ? exit : null;
    }

    function setAccess(allowed, permissions = []) {
        signedIn = allowed;
        access = new Set(allowed ? permissions : []);
        canUseTasks = access.has("wms_ext_tasks");
        document.body.toggleAttribute("data-wmsplus-history-access", access.has("wms_ext_history"));
        document.body.toggleAttribute("data-wmsplus-task-status-access", access.has("wms_ext_task_status"));
        document.body.toggleAttribute("data-wmsplus-verdict-access", canUseTasks);
        document.body.toggleAttribute("data-wmsplus-no-shk-feed-access", access.has("wms_ext_feed"));
        const canSearch = access.has("wms_ext_search");
        if (reportedAccess !== canSearch) {
            reportedAccess = canSearch;
            void chrome.runtime.sendMessage({ type: "wmsplus-session-visibility", active: canSearch }).catch(() => {});
        }
        headerMenu.setReady(allowed);
        headerMenu.setDrawerAccess((action) => access.has(drawerAccess[action]));
        if (activeDrawer && !access.has(drawerAccess[activeDrawer.action])) closeDrawer();
        if (allowed && !canUseTasks) sessionStorage.removeItem(taskbookKey);
        if (activeWorkspace && !access.has(activeWorkspace.page.permission)) closeWorkspace();
        if (!canSearch) document.getElementById("wmsplus-extension-search")?.remove();
        reconcile();
    }

    function signOut(button) {
        if (signingOut || !button) return;
        signingOut = true;
        sessionStorage.removeItem(taskbookKey);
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

    function confirmLogout() {
        const exit = getNativeExit();
        if (!exit || signingOut || document.querySelector(".wmsplus-logout-dialog")) return;

        const dialog = document.createElement("dialog");
        dialog.className = "wmsplus-logout-dialog";
        dialog.setAttribute("aria-labelledby", "wmsplus-logout-title");
        dialog.setAttribute("aria-describedby", "wmsplus-logout-description");

        const title = document.createElement("h2");
        title.id = "wmsplus-logout-title";
        title.textContent = "Выйти из WMS и WMS+?";
        const description = document.createElement("p");
        description.id = "wmsplus-logout-description";
        description.textContent = "Для продолжения работы потребуется снова войти.";

        const actions = document.createElement("form");
        actions.method = "dialog";
        const cancel = document.createElement("button");
        cancel.type = "submit";
        cancel.value = "cancel";
        cancel.autofocus = true;
        cancel.textContent = "Отмена";
        const confirm = document.createElement("button");
        confirm.type = "submit";
        confirm.value = "logout";
        confirm.textContent = "Выйти";
        actions.append(cancel, confirm);
        dialog.append(title, description, actions);

        dialog.addEventListener("close", () => {
            dialog.remove();
            if (dialog.returnValue === "logout" && signedIn) signOut(getNativeExit());
        }, { once: true });
        document.body.append(dialog);
        dialog.showModal();
    }

    const headerMenu = createWmsplusHeaderMenu((action) => {
        if (action === "logout") {
            confirmLogout();
        } else if (action === "profile") {
            if (activeDrawer?.action !== "taskbook") closeDrawer();
            closeWorkspace();
            const profilePath = "/profile/employee-profile";
            if (location.pathname.replace(/\/$/, "") === profilePath) return;
            const link = [...document.querySelectorAll("wh-app-menu a[href]")]
                .find((item) => new URL(item.href).pathname === profilePath);
            if (link) link.click();
            else location.assign(profilePath);
        } else if (action === "taskbook" && canUseTasks) {
            openDrawer(action);
        } else if (access.has(drawerAccess[action])) {
            if (activeWorkspace?.page === tasksPage) dispatchAction(activeWorkspace, action);
            else openDrawer(action);
        }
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
        for (const link of document.querySelectorAll("[data-wmsplus-workspace-link]")) {
            const selected = link.dataset.wmsplusWorkspaceLink === activeWorkspace?.page.permission;
            link.classList.toggle("mdc-list-item--activated", selected);
            if (selected) link.setAttribute("aria-current", "page");
            else link.removeAttribute("aria-current");
        }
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
        const docked = activeDrawer?.action === "taskbook" && !activeDrawer.frame.hidden;
        if (mount?.nativeTitle === nativeTitle && mount?.nativeExit === nativeExit
            && mount.docked === docked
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
            headerMenu.element.classList.toggle("wmsplus-header-docked", docked);
            if (docked) document.body.append(headerMenu.element);
            else nativeExit.after(headerMenu.element);
            nativeExit.setAttribute(replacedHeader, "");
        }
        headerMount = { nativeTitle, nativeExit, title, docked };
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

    function closeDrawer() {
        if (!activeDrawer) return;
        clearTimeout(activeDrawer.timeout);
        if (activeDrawer.action === "taskbook") sessionStorage.removeItem(taskbookKey);
        activeDrawer.frame.remove();
        activeDrawer = null;
        syncWorkspaceHeader();
    }

    function finishTaskbookNavigation() {
        if (!taskbookNavigation) return;
        clearTimeout(taskbookNavigation.timeout);
        taskbookNavigation = null;
        delete document.documentElement.dataset.wmsplusPendingShk;
    }

    function navigateFromTaskbook(shk) {
        if (typeof shk !== "string" || !/^[0-9]{6,32}$/.test(shk)) return;
        const path = "/goods/status/history?id=" + shk;
        if (location.pathname + location.search === path) return;
        finishTaskbookNavigation();
        try {
            // Angular's normal location listener applies the route and its guards.
            history.pushState(null, "", path);
        } catch {
            location.assign(path);
            return;
        }
        document.documentElement.dataset.wmsplusPendingShk = shk;
        const timeout = setTimeout(() => {
            if (location.pathname + location.search === path) location.reload();
            finishTaskbookNavigation();
        }, 4000);
        taskbookNavigation = { path, shk, timeout };
        window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
    }

    function openDrawer(action) {
        if (action === "taskbook" && activeDrawer?.action === action) {
            activeDrawer.frame.focus();
            return;
        }
        closeDrawer();
        const frame = document.createElement("iframe");
        frame.className = "wmsplus-opp-drawer";
        if (action === "taskbook") {
            frame.classList.add("wmsplus-taskbook");
            sessionStorage.setItem(taskbookKey, "1");
        }
        frame.title = { taskbook: "Задачник", notifications: "Уведомления", feed: "Лента без ШК", shift: "Пульс смены" }[action];
        frame.referrerPolicy = "no-referrer";
        frame.sandbox.value = "allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";
        frame.allow = "clipboard-write";
        frame.src = tasksPage.url + "&drawer=" + encodeURIComponent(action);
        frame.hidden = true;
        activeDrawer = { frame, action, address: location.href, timeout: setTimeout(closeDrawer, 20000) };
        document.body.append(frame);
    }

    function openWorkspace(page) {
        if (!access.has(page.permission)) return;
        const area = document.querySelector("mat-sidenav-content");
        if (!area) return;
        if (activeWorkspace?.area === area && activeWorkspace.page === page) {
            closeNativeMenu();
            return;
        }
        closeWorkspace();

        const panel = document.createElement("section");
        panel.className = "wmsplus-opp-workspace";
        panel.setAttribute("aria-label", page.title);

        const frame = document.createElement("iframe");
        frame.title = page.title;
        frame.referrerPolicy = "no-referrer";
        frame.sandbox.value = "allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";
        frame.allow = "clipboard-write";
        frame.src = page.url;
        const workspace = { area, panel, frame, page, address: location.href };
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

    function nativeGroupTitle(section) {
        return section.querySelector("mat-expansion-panel-header mat-panel-description")?.textContent.trim();
    }

    function setMenuExpanded({ panel, header, wrapper }, expanded) {
        panel.classList.toggle("mat-expanded", expanded);
        panel.classList.toggle("mat-expansion-panel-spacing", expanded);
        header.classList.toggle("mat-expanded", expanded);
        header.setAttribute("aria-expanded", String(expanded));
        wrapper.toggleAttribute("inert", !expanded);
    }

    const nativeMenuObserver = new MutationObserver((changes) => {
        if (!changes.some(({ target }) => target.matches("mat-expansion-panel-header[aria-expanded=true]")
            && !target.closest(".wmsplus-menu-section"))) return;
        for (const group of customGroups.values()) setMenuExpanded(group, false);
    });

    function createMenuLink(page, template) {
        const link = template.cloneNode(true);
        const label = link.querySelector(".mat-mdc-list-item-title");
        if (!label) return null;
        label.textContent = page.title;
        link.classList.remove("active", "mdc-list-item--activated");
        link.classList.add(page.linkClass);
        link.dataset.wmsplusWorkspaceLink = page.permission;
        for (const attr of ["id", "target", "title", "aria-current"]) link.removeAttribute(attr);
        link.href = page.url;
        link.querySelector(".mat-mdc-list-item-unscoped-content")?.replaceChildren();
        link.addEventListener("click", (event) => {
            event.preventDefault();
            openWorkspace(page);
        });
        return link;
    }

    // A matching WMS+ page can be the only result in its group. In that case
    // Angular omits the native group entirely, so mount a separate panel.
    function createMenuGroup(page, template, accordion, searching) {
        const section = template.cloneNode();
        const panel = template.querySelector("mat-expansion-panel").cloneNode(true);
        const header = panel.querySelector("mat-expansion-panel-header");
        const title = header?.querySelector("mat-panel-description");
        const wrapper = panel.querySelector(".mat-expansion-panel-content-wrapper");
        const content = wrapper?.querySelector(".mat-expansion-panel-content");
        const list = content?.querySelector("mat-nav-list");
        if (!title || !list) return null;

        section.classList.add("wmsplus-menu-section");
        panel.classList.add("mat-expansion-panel-animations-enabled");
        header.id = page.permission + "-header";
        header.classList.remove("cdk-focused", "cdk-keyboard-focused", "cdk-mouse-focused", "cdk-program-focused", "cdk-touch-focused");
        content.id = page.permission + "-content";
        header.setAttribute("aria-controls", content.id);
        content.setAttribute("aria-labelledby", header.id);
        title.textContent = page.group;
        if (page === tasksPage) {
            const icon = header.querySelector("mat-panel-title mat-icon");
            if (icon) icon.textContent = "assignment";
        }
        const item = createMenuLink(page, list.querySelector("a[mat-list-item]"));
        if (!item) return null;
        list.replaceChildren(item);
        section.append(panel);
        const group = { section, panel, header, wrapper };
        setMenuExpanded(group, searching);
        header.addEventListener("click", () => {
            const opening = header.getAttribute("aria-expanded") === "false";
            if (opening) {
                accordion.querySelector("mat-expansion-panel-header[aria-expanded=true]:not(.wmsplus-menu-section *)")?.click();
                for (const other of customGroups.values()) {
                    if (other !== group) setMenuExpanded(other, false);
                }
            }
            setMenuExpanded(group, opening);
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
        if (page === tasksPage) accordion.prepend(section);
        else accordion.append(section);
        return group;
    }

    function normalizeMenuSearch(value) {
        return value.trim().toLocaleLowerCase("ru").replaceAll("ё", "е");
    }

    function reconcileMenu() {
        const root = document.querySelector("wh-app-menu");
        const query = normalizeMenuSearch(root?.querySelector(".navigation-search input")?.value || "");
        const words = query.split(/\s+/).filter(Boolean);
        const allowedPages = getNativeExit() ? menuPages.filter((page) => access.has(page.permission)
            && words.every((word) => normalizeMenuSearch(page.title).includes(word))) : [];
        const nativeAccordion = root?.querySelector("mat-accordion:not([data-wmsplus-search-menu])");
        if (root && !nativeAccordion && query && allowedPages.length && groupTemplates.size) {
            if (searchAccordion?.parentElement !== root) {
                searchAccordion = document.createElement("mat-accordion");
                searchAccordion.className = "mat-accordion";
                searchAccordion.dataset.wmsplusSearchMenu = "";
                root.append(searchAccordion);
            }
        } else {
            searchAccordion?.remove();
            searchAccordion = null;
        }
        const accordion = nativeAccordion || searchAccordion;
        const nativeSections = [...(nativeAccordion?.querySelectorAll(":scope > .wh-menu-section-panel:not(.wmsplus-menu-section)") || [])];
        const sections = new Map(nativeSections.map((section) => [nativeGroupTitle(section), section]));
        if (accordion !== observedAccordion) {
            nativeMenuObserver.disconnect();
            if (accordion) nativeMenuObserver.observe(accordion, { attributes: true, attributeFilter: ["aria-expanded"], subtree: true });
            observedAccordion = accordion;
        }
        for (const [title, section] of sections) {
            const key = menuPages.some((page) => page.group === title) ? title : "";
            if (groupTemplates.has(key) || !section.querySelector("a[mat-list-item]:not([data-wmsplus-workspace-link]) .mat-mdc-list-item-title")) continue;
            const template = section.cloneNode(true);
            template.querySelectorAll("[data-wmsplus-workspace-link]").forEach((link) => link.remove());
            groupTemplates.set(key, template);
        }
        for (const page of menuPages) {
            const allowed = accordion && allowedPages.includes(page);
            const native = sections.get(page.group);
            const list = allowed && native?.querySelector("mat-nav-list");
            const useCustomGroup = allowed && !list && (page === tasksPage || (query && !native));
            let group = customGroups.get(page);
            if (group && (!useCustomGroup || group.section.parentElement !== accordion)) {
                group.section.remove();
                customGroups.delete(page);
                group = null;
            }
            let kept = false;
            for (const link of root?.querySelectorAll("." + page.linkClass) || []) {
                if (!kept && (link.parentElement === list || group?.section.contains(link))) kept = true;
                else link.remove();
            }
            if (list && !kept) {
                const template = list.querySelector("a[mat-list-item]:not([data-wmsplus-workspace-link])")
                    || (groupTemplates.get(page.group) || groupTemplates.get(""))?.querySelector("a[mat-list-item]");
                const link = template && createMenuLink(page, template);
                if (link) list.append(link);
            }
            if (group && query && query !== previousMenuQuery) setMenuExpanded(group, true);
            if (useCustomGroup && !group) {
                const template = groupTemplates.get(page.group) || groupTemplates.values().next().value;
                if (!template) continue;
                group = createMenuGroup(page, template, accordion, Boolean(query));
                if (group) customGroups.set(page, group);
            }
        }
        previousMenuQuery = query;
        syncSelection();
    }

    function syncTaskbookShk() {
        const drawer = activeDrawer;
        if (drawer?.action !== "taskbook" || drawer.frame.hidden) return;
        const spans = document.querySelectorAll("app-goods-history app-goods-title > span");
        const query = new URLSearchParams(location.search).get("id");
        const title = [...spans].map((span) => span.textContent.trim().match(/^Идентификатор товара (\d{6,32})$/)?.[1]).find(Boolean);
        const shk = location.pathname.replace(/\/$/, "") === "/goods/status/history" ? (/^\d{6,32}$/.test(query) ? query : title || "") : "";
        if (drawer.shk === shk) return;
        drawer.shk = shk;
        drawer.frame.contentWindow?.postMessage({ type: "wmsplus-taskbook-current-shk", shk }, workspaceOrigin);
    }

    function reconcile() {
        pendingFrame = 0;
        if (taskbookNavigation) {
            const { path, shk } = taskbookNavigation;
            const title = document.querySelectorAll("app-goods-history app-goods-title > span");
            if (location.pathname + location.search !== path
                || [...title].some((el) => el.textContent.trim() === "Идентификатор товара " + shk)) finishTaskbookNavigation();
        }
        if (activeDrawer && activeDrawer.action !== "taskbook" && activeDrawer.address !== location.href) closeDrawer();
        if (activeWorkspace && (!activeWorkspace.panel.isConnected || activeWorkspace.address !== location.href)) closeWorkspace();
        if (canUseTasks && getNativeExit() && !activeDrawer && sessionStorage.getItem(taskbookKey) === "1") openDrawer("taskbook");
        syncTaskbookShk();
        placeProfileLogin();
        reconcileMenu();
        syncWorkspaceHeader();
    }

    function scheduleReconcile() {
        if (!pendingFrame) pendingFrame = requestAnimationFrame(reconcile);
    }

    document.addEventListener("input", (event) => {
        if (event.target.matches?.("wh-app-menu .navigation-search input")) scheduleReconcile();
    }, true);
    document.addEventListener("click", (event) => {
        if (event.target.closest?.("wh-app-menu .navigation-search")) scheduleReconcile();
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
        if (link && !link.hasAttribute("data-wmsplus-workspace-link") && link.target !== "_blank") closeWorkspace();
    }, true);
    document.addEventListener("pointerdown", (event) => {
        if (event.target instanceof Node && !headerMenu.element.contains(event.target)) headerMenu.close();
    }, true);
    window.addEventListener("message", (event) => {
        if (event.origin !== workspaceOrigin) return;
        if (event.source === auth.frame.contentWindow) {
            if (event.data?.type === "wmsplus-profile-session" && !signingOut) {
                const allowed = event.data.signedIn === true;
                if (allowed) auth.hide();
                setAccess(allowed, Array.isArray(event.data.extensionAccess) ? event.data.extensionAccess : []);
            }
            if (event.data?.type === "wmsplus-profile-logout-result") finishLogout(event.data.ok === true);
            return;
        }
        if (activeDrawer && event.source === activeDrawer.frame.contentWindow) {
            if (event.data?.type === "wmsplus-opp-drawer-closed") closeDrawer();
            else if (activeDrawer.action === "taskbook" && canUseTasks && event.data?.type === "wmsplus-open-native-item-history") {
                navigateFromTaskbook(event.data.shk);
            }
            else if (event.data?.type === "wmsplus-opp-menu-state") {
                clearTimeout(activeDrawer.timeout);
                activeDrawer.frame.hidden = false;
                delete activeDrawer.shk;
                syncTaskbookShk();
                syncWorkspaceHeader();
                activeDrawer.frame.focus();
            }
            return;
        }
        const workspace = activeWorkspace;
        if (!workspace || event.source !== workspace.frame.contentWindow) return;
        if (workspace.page === tasksPage && canUseTasks && event.data?.type === "wmsplus-open-native-item-history") {
            const shk = event.data.shk;
            if (typeof shk === "string" && /^[0-9]{6,32}$/.test(shk)) location.assign("/goods/status/history?id=" + shk);
            return;
        }
        if (workspace.page === rolesPage && event.data?.type === "wmsplus-extension-access-updated") {
            sendAuth("wmsplus-profile-connect");
            return;
        }
        if (event.data?.type === "wmsplus-opp-menu-state") {
            workspace.ready = true;
            headerMenu.setAlert(event.data.hasAlert === true);
            if (workspace.action) dispatchAction(workspace, workspace.action);
        }
        if (event.data?.type === "wmsplus-opp-menu-dismiss") headerMenu.close();
    });
    window.addEventListener("focus", () => { if (!signingOut) sendAuth("wmsplus-profile-connect"); });
    window.navigation?.addEventListener("currententrychange", scheduleReconcile);
    document.addEventListener("wmsplus-taskbook-verdict-saved", () => {
        if (activeDrawer?.action === "taskbook") {
            activeDrawer.frame.contentWindow?.postMessage({ type: "wmsplus-taskbook-reload" }, workspaceOrigin);
        }
    });
    window.addEventListener("popstate", scheduleReconcile);
    window.addEventListener("hashchange", scheduleReconcile);
    new MutationObserver(scheduleReconcile).observe(document.body, { childList: true, characterData: true, subtree: true });
    reconcile();
})();
