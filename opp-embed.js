(() => {
    const workspace = location.pathname.endsWith("/tasks-wms.html");
    if (!workspace && (window.parent === window || new URLSearchParams(location.search).get("wmsEmbed") !== "opp")) return;

    const requestedDrawer = workspace && window.parent !== window ? new URLSearchParams(location.search).get("drawer") : "";
    const drawer = ["taskbook", "notifications", "feed", "shift"].includes(requestedDrawer) ? requestedDrawer : "";
    const requestedFeedItem = drawer === "feed" ? new URLSearchParams(location.search).get("feedItem") : "";
    const feedItem = /^[0-9a-f-]{36}$/i.test(requestedFeedItem || "") ? requestedFeedItem : "";
    const requestedShk = workspace && window.parent !== window ? new URLSearchParams(location.search).get("verdictShk") : "";
    const verdictShk = !drawer && /^[0-9]{6,32}$/.test(requestedShk || "") ? requestedShk : "";
    const inlineVerdict = Boolean(verdictShk) && new URLSearchParams(location.search).get("inlineVerdict") === "1";
    const accessCode = workspace ? (drawer && drawer !== "taskbook" ? "wms_ext_" + drawer : "wms_ext_tasks") : "opp_tasks";
    const loginParams = new URLSearchParams({ workspace: "opp", headerMenu: "16" });
    if (drawer) loginParams.set("drawer", drawer);
    if (feedItem) loginParams.set("feedItem", feedItem);
    if (verdictShk) loginParams.set("verdictShk", verdictShk);
    if (inlineVerdict) loginParams.set("inlineVerdict", "1");
    const loginUrl = workspace ? "search_login.html?" + loginParams + "#wmsPage=opp-workspace" : "search_login.html#wmsPage=opp";
    const root = document.documentElement;
    if (drawer) root.classList.add("wms-opp-drawer");
    if (drawer === "taskbook") root.classList.add("wms-taskbook-page");
    if (verdictShk) root.classList.add("wms-native-verdict");
    if (inlineVerdict) root.classList.add("wms-native-verdict-inline");
    root.classList.add("wms-opp-embed-pending");
    const notice = document.createElement("section");
    notice.className = "wms-opp-embed-notice";
    notice.setAttribute("role", "status");
    const caption = document.createElement("p");
    caption.textContent = "Проверяем доступ к задачам ОПП…";
    notice.append(caption);
    document.body.prepend(notice);

    async function signOut() {
        try {
            await window.supabaseClient.auth.signOut({ scope: "local" });
        } finally {
            clearAllCaches();
            window.location.replace(loginUrl);
        }
    }

    async function checkAccess() {
        const client = window.supabaseClient;
        if (!client) throw new Error("Supabase SDK unavailable");
        const { data: sessionData, error: sessionError } = await client.auth.getSession();
        if (!sessionData?.session) {
            if (sessionError) await client.auth.signOut({ scope: "local" }).catch(() => {});
            clearAllCaches();
            window.location.replace(loginUrl);
            return null;
        }

        const { data, error } = await client.from("users")
            .select("id,fio,accesses,user_wh_id")
            .eq("auth_uid", sessionData.session.user.id)
            .maybeSingle();
        if (error) throw error;
        const accesses = Array.isArray(data?.accesses) ? data.accesses
            : String(data?.accesses || "").split(",").map((role) => role.trim());
        if (!data || !accesses.includes(accessCode)) {
            caption.textContent = drawer ? "У этой учётной записи нет доступа к этой функции." : "У этой учётной записи нет доступа к «Задачам ОПП».";
            const switchAccount = document.createElement("button");
            switchAccount.type = "button";
            switchAccount.className = "btn btn-outline";
            switchAccount.textContent = "Войти под другой учётной записью";
            switchAccount.addEventListener("click", () => { void signOut().catch(() => {}); });
            notice.append(switchAccount);
            return null;
        }

        const whName = await getWarehouseNameById(data.user_wh_id).catch(() => "");
        const user = { id: data.id, name: data.fio || "", accesses, user_wh_id: data.user_wh_id, wh_name: whName || "" };
        localStorage.setItem("user", JSON.stringify(user));
        saveCache("user_cache", user);
        if (!workspace) {
            updateUserName(user.name);
            updateHeaderWarehouseName(user.wh_name);
        }
        notice.remove();
        root.classList.remove("wms-opp-embed-pending");
        return user;
    }

    const ready = checkAccess().catch(() => {
        caption.textContent = "Не удалось проверить доступ к задачам ОПП. Откройте раздел ещё раз.";
        return null;
    });
    window.wmsOppEmbed = { ready, signOut, workspace, drawer, feedItem, verdictShk, inlineVerdict };
})();
