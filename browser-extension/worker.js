import { invalidBarcodeMessage, normalizeBarcode, panelKey, searchUrl } from "./search-link.js";

chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.removeAll(() => {
        const options = { contexts: ["selection"], documentUrlPatterns: ["https://*/*", "http://*/*"] };
        chrome.contextMenus.create({ ...options, id: "wmsplus-sidebar", title: "Найти ШК в WMS+ (боковая панель)" });
        chrome.contextMenus.create({ ...options, id: "wmsplus-overlay", title: "Найти ШК в WMS+ (внутри страницы)" });
        chrome.contextMenus.create({
            id: "wmsplus-history",
            title: "Добавить события WMS+ в историю",
            contexts: ["page", "selection"],
            documentUrlPatterns: ["https://wms.wbwh.tech/goods/status/history*"],
        });
    });
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
});

chrome.windows.onRemoved.addListener((windowId) => {
    chrome.storage.session.remove(panelKey(windowId)).catch(console.error);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (tab?.id == null || tab.windowId == null) return;
    if (info.menuItemId === "wmsplus-history") {
        chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ["overlay.js", "history-content.js"],
        }).catch(console.error);
        return;
    }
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
