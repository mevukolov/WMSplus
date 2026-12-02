import { invalidBarcodeMessage, normalizeBarcode, panelKey, searchUrl } from "./search-link.js";

chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.removeAll(() => {
        const options = { contexts: ["selection"], documentUrlPatterns: ["https://*/*", "http://*/*"] };
        chrome.contextMenus.create({ ...options, id: "wmsplus-sidebar", title: "Найти ШК в WMS+ (боковая панель)" });
        chrome.contextMenus.create({ ...options, id: "wmsplus-overlay", title: "Найти ШК в WMS+ (внутри страницы)" });
    });
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
});

chrome.windows.onRemoved.addListener((windowId) => {
    chrome.storage.session.remove(panelKey(windowId)).catch(console.error);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (tab?.id == null || tab.windowId == null) return;
    if (!["wmsplus-sidebar", "wmsplus-overlay"].includes(info.menuItemId)) return;
    const barcode = normalizeBarcode(info.selectionText);

    if (info.menuItemId === "wmsplus-overlay" && barcode) {
        chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: showSearchOverlay,
            args: [searchUrl(barcode)],
        }).catch(() => chrome.tabs.create({ url: searchUrl(barcode), openerTabId: tab.id }).catch(console.error));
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

function showSearchOverlay(url) {
    const overlayId = "wmsplus-extension-search";
    document.getElementById(overlayId)?.remove();
    const host = document.createElement("div");
    host.id = overlayId;
    const shadow = host.attachShadow({ mode: "closed" });
    const css = new CSSStyleSheet();
    css.replaceSync(`
        :host {
            all: initial !important;
            position: fixed !important;
            z-index: 2147483647 !important;
            top: 16px !important;
            right: 16px !important;
            display: block !important;
            width: min(460px, calc(100vw - 32px)) !important;
            height: min(760px, calc(100vh - 32px)) !important;
        }
        aside {
            box-sizing: border-box;
            display: grid;
            grid-template-rows: auto minmax(0, 1fr);
            height: 100%;
            overflow: hidden;
            border: 1px solid #e3dcfa;
            border-radius: 20px;
            background: #f7f8fb;
            box-shadow: 0 16px 54px #24203840;
            color: #242038;
            font: 14px/1.3 system-ui, sans-serif;
        }
        header { display: flex; align-items: center; gap: 12px; padding: 10px 12px 10px 16px; background: #fff; }
        strong { flex: 1; }
        a { color: #5330cc; font-weight: 650; }
        button { border: 0; border-radius: 10px; background: #f0ebff; color: #242038; width: 36px; height: 36px; font-size: 22px; cursor: pointer; }
        iframe { width: 100%; height: 100%; border: 0; }
    `);
    shadow.adoptedStyleSheets = [css];
    const panel = document.createElement("aside");
    panel.setAttribute("aria-label", "Поиск WMS+");
    const header = document.createElement("header");
    const title = document.createElement("strong");
    title.textContent = "WMS+";
    const fallback = document.createElement("a");
    fallback.href = url;
    fallback.target = "_blank";
    fallback.rel = "noopener noreferrer";
    fallback.textContent = "В новой вкладке";
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "×";
    close.setAttribute("aria-label", "Закрыть панель WMS+");
    close.addEventListener("click", () => host.remove());
    shadow.addEventListener("keydown", (event) => {
        if (event.key === "Escape") host.remove();
    });
    const frame = document.createElement("iframe");
    frame.title = "Поиск WMS+";
    frame.referrerPolicy = "no-referrer";
    frame.sandbox.value = "allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox";
    frame.src = url;
    header.append(title, fallback, close);
    panel.append(header, frame);
    shadow.append(panel);
    document.documentElement.append(host);
    close.focus({ preventScroll: true });
}
