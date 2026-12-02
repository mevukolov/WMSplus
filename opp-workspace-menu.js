(() => {
    const corporateOrigin = "https://wms.wbwh.tech";
    if (window.parent === window) return;

    const controls = new Map([
        ["notifications", "tasksMenuNotifications"],
        ["feed", "tasksMenuFeed"],
        ["shift", "tasksMenuStaffStats"],
        ["profile", "tasksMenuProfile"],
        ["logout", "tasksMenuLogout"],
    ]);
    const drawer = new URLSearchParams(location.search).get("drawer");
    const drawerControl = ["notifications", "feed", "shift"].includes(drawer) && controls.get(drawer);
    if (drawerControl) document.documentElement.classList.add("wms-opp-drawer");

    document.addEventListener("DOMContentLoaded", () => {
        void window.wmsOppEmbed.ready.then((user) => {
            if (!user) return;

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
                const id = controls.get(event.data.action);
                if (id) document.getElementById(id)?.click();
            });

            function dismiss() {
                window.parent.postMessage({ type: "wmsplus-opp-menu-dismiss" }, corporateOrigin);
            }
            document.addEventListener("pointerdown", dismiss);
            document.addEventListener("keydown", (event) => { if (event.key === "Escape") dismiss(); });
            if (notifications) new MutationObserver(sendState).observe(notifications, { attributes: true, attributeFilter: ["class"] });
            if (drawerControl) {
                document.getElementById(drawerControl)?.click();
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
