import { invalidBarcodeMessage, normalizeBarcode, panelKey, searchUrl } from "./search-link.js";

const corporateOrigin = "https://wms.wbwh.tech";
let sessionVisibility = Promise.resolve();

function updateMenuVisibility(active) {
    sessionVisibility = sessionVisibility.catch(console.error).then(async () => {
        await new Promise((resolve) => chrome.contextMenus.removeAll(resolve));
        await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: active });
        await chrome.sidePanel.setOptions({ enabled: active });
        if (!active) return;
        const options = { contexts: ["selection"], documentUrlPatterns: [corporateOrigin + "/*"] };
        chrome.contextMenus.create({ ...options, id: "wmsplus-sidebar", title: "Найти ШК в WMS+ (боковая панель)" });
        chrome.contextMenus.create({ ...options, id: "wmsplus-overlay", title: "Найти ШК в WMS+ (внутри страницы)" });
    });
}

chrome.runtime.onInstalled.addListener(() => updateMenuVisibility(false));
chrome.runtime.onStartup.addListener(() => updateMenuVisibility(false));
chrome.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== "wmsplus-session-visibility" || sender.origin !== corporateOrigin || sender.frameId !== 0) return;
    updateMenuVisibility(message.active === true);
});

chrome.windows.onRemoved.addListener((windowId) => {
    chrome.storage.session.remove(panelKey(windowId)).catch(console.error);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (tab?.id == null || tab.windowId == null) return;
    if (!["wmsplus-sidebar", "wmsplus-overlay"].includes(info.menuItemId)) return;
    const barcode = normalizeBarcode(info.selectionText);

    if (info.menuItemId === "wmsplus-overlay" && barcode) {
        const url = searchUrl(barcode);
        const target = { tabId: tab.id };
        chrome.scripting.executeScript({ target, files: ["overlay.js"] })
            .then(() => chrome.scripting.executeScript({
                target,
                func: (searchPage) => { globalThis.wmsPlusShowSearchOverlay(searchPage); },
                args: [url],
            }))
            .catch(() => chrome.tabs.create({ url, openerTabId: tab.id }).catch(console.error));
        return;
    }

    const value = {
        barcode,
        message: barcode ? "" : invalidBarcodeMessage,
        requestedAt: Date.now(),
    };
    // The browser requires open() to run as part of the menu click.
    const opening = chrome.sidePanel.open({ windowId: tab.windowId });
    const saving = chrome.storage.session.set({ [panelKey(tab.windowId)]: value });
    Promise.all([opening, saving]).catch(console.error);
});
