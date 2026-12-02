import { panelKey, searchUrl } from "./search-link.js";

const openSearch = document.getElementById("openSearch");
const status = document.getElementById("status");
const searchFrame = document.getElementById("searchFrame");
let latestRequest;

function showSearch(request) {
    latestRequest = request;
    const url = searchUrl(request?.barcode);
    openSearch.href = url;
    status.textContent = request?.message || "";
    status.hidden = !status.textContent;
    const frame = document.createElement("iframe");
    frame.title = "Поиск WMS+";
    frame.referrerPolicy = "no-referrer";
    frame.sandbox.value = "allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox";
    frame.src = url;
    searchFrame.replaceChildren(frame);
}

async function init() {
    const { id } = await chrome.windows.getCurrent();
    const key = panelKey(id);
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "session" && changes[key]) showSearch(changes[key].newValue || {});
    });
    const initial = await chrome.storage.session.get(key);
    if (!latestRequest) showSearch(initial[key] || {});
}

init().catch(() => showSearch({ message: "Не удалось получить выбранный ШК. Введите его в поиске WMS+." }));
