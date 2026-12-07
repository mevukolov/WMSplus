(() => {
    const corporateOrigin = "https://wms.wbwh.tech";
    if (window.parent === window) return;

    const controls = new Map([
        ["notifications", "tasksMenuNotifications"],
        ["feed", "tasksMenuFeed"],
        ["shift", "tasksMenuStaffStats"],
    ]);
    const drawer = window.wmsOppEmbed.drawer;
    const feedItem = window.wmsOppEmbed.feedItem;
    const drawerControl = ["notifications", "feed", "shift"].includes(drawer) && controls.get(drawer);
    if (drawerControl) document.documentElement.classList.add("wms-opp-drawer");

    document.addEventListener("DOMContentLoaded", () => {
        void window.wmsOppEmbed.ready.then(async (user) => {
            if (!user) return;
            if (window.wmsOppEmbed.verdictShk) {
                const resize = window.wmsOppEmbed.inlineVerdict ? new ResizeObserver(() => {
                    const height = Math.ceil(document.body.getBoundingClientRect().height);
                    if (height > 0) window.parent.postMessage({ type: "wmsplus-native-verdict-resize", height }, corporateOrigin);
                }) : null;
                resize?.observe(document.body);
                const activeForm = ".wms-native-verdict-picker, body > .tasks-flow-modal:is(.active, .is-closing)";
                const observer = new MutationObserver(() => {
                    if (document.querySelector(activeForm)) return;
                    observer.disconnect();
                    resize?.disconnect();
                    window.parent.postMessage({ type: "wmsplus-native-verdict-closed" }, corporateOrigin);
                });
                observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
                return;
            }

            const notifications = document.getElementById("tasksMenuNotifications");
            function sendState() {
                window.parent.postMessage({
                    type: "wmsplus-opp-menu-state",
                    hasAlert: notifications?.classList.contains("has-alert") === true,
                }, corporateOrigin);
            }

            window.addEventListener("message", (event) => {
                if (event.origin !== corporateOrigin || event.source !== window.parent) return;
                if (event.data?.type === "wmsplus-opp-menu-connect") sendState();
                if (event.data?.type !== "wmsplus-opp-menu-action") return;
                const action = event.data.action;
                if (!["notifications", "feed", "shift"].includes(action) || !user.accesses.includes("wms_ext_" + action)) return;
                if (!drawer || drawer === action) document.getElementById(controls.get(action))?.click();
            });

            function dismiss() {
                window.parent.postMessage({ type: "wmsplus-opp-menu-dismiss" }, corporateOrigin);
            }
            document.addEventListener("pointerdown", dismiss);
            document.addEventListener("keydown", (event) => { if (event.key === "Escape") dismiss(); });
            if (notifications) new MutationObserver(sendState).observe(notifications, { attributes: true, attributeFilter: ["class"] });
            if (drawerControl) {
                if (feedItem) {
                    try {
                        const { data: item, error } = await window.supabaseClient.rpc("wms_extension_no_shk_card", { p_id: feedItem });
                        if (error || !item || !window.__openIntakeSubmissionCard) throw new Error();
                        window.__openIntakeSubmissionCard(item);
                    } catch {
                        const info = document.getElementById("intakeSearchPhotoInfoContent");
                        info.textContent = "Не удалось открыть карточку товара.";
                        document.getElementById("intakeSearchPhotoImg").hidden = true;
                        document.getElementById("intakeAssignShkRow").hidden = true;
                        const modal = document.getElementById("intakeSearchPhotoModal");
                        modal.classList.add("active");
                        modal.setAttribute("aria-hidden", "false");
                    }
                } else document.getElementById(drawerControl)?.click();
                const selector = "body > .tasks-flow-modal:is(.active, .is-closing)";
                const observer = new MutationObserver(() => {
                    if (document.querySelector(selector)) return;
                    observer.disconnect();
                    window.parent.postMessage({ type: "wmsplus-opp-drawer-closed" }, corporateOrigin);
                });
                if (!document.querySelector(selector)) {
                    window.parent.postMessage({ type: "wmsplus-opp-drawer-closed" }, corporateOrigin);
                    return;
                }
                observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
            }
            sendState();
        });
    }, { once: true });
})();
