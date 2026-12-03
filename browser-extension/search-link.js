export function normalizeBarcode(selection) {
    const text = String(selection ?? "").trim();
    return /^[0-9]{6,32}$/.test(text) ? text : "";
}

export function searchUrl(barcode) {
    const url = new URL("https://mevukolov.github.io/WMSplus/search.html?extensionSearch=1");
    const value = normalizeBarcode(barcode);
    if (value) url.hash = "shk=" + value;
    return url.href;
}

export function panelKey(windowId) {
    return "wmsplus.search." + windowId;
}

export const invalidBarcodeMessage = "Выделите один ШК целиком. Он должен состоять из цифр.";
