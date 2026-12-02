(function () {
    "use strict";

    function safeHttpUrl(value) {
        try {
            const url = new URL(value);
            return ["http:", "https:"].includes(url.protocol) ? url.href : "";
        } catch {
            return "";
        }
    }

    function render(target, { title, infos, subtitle, formatDateTime, onClose, copyText, onCopyResult }) {
        function element(tag, className, value) {
            const node = document.createElement(tag);
            node.className = className;
            if (value) node.textContent = value;
            return node;
        }

        const head = element("div", "work-head");
        const heading = document.createElement("div");
        heading.append(element("h3", "work-title", title), element("p", "work-subtitle", subtitle || "Детали из базы 2ШК/ПУ."));
        const close = element("button", "btn btn-square special-info-close", "×");
        close.type = "button";
        close.setAttribute("aria-label", "Закрыть");
        close.addEventListener("click", onClose);
        head.append(heading, close);

        const list = element("div", "special-info-list");
        for (const info of infos || []) {
            const card = element("article", "special-info-card");
            const lines = [
                ["Тип", info.tag_name],
                ["ШК в задаче", info.matched_shk],
                ["Второй ШК", info.second_shk],
                ["Дата события", info.created_at && formatDateTime(info.created_at)],
                ["Склад", info.wh_id],
            ];
            for (const [label, value] of lines) {
                const field = element("button", "special-info-line copyable");
                field.type = "button";
                field.title = "Нажми, чтобы скопировать";
                field.append(element("span", "", label), element("strong", "", value || "-"));
                field.addEventListener("click", async () => {
                    if (value && value !== "-") onCopyResult(await copyText(value));
                });
                card.append(field);
            }
            const links = [...new Set([info.media, info.media2].map(safeHttpUrl).filter(Boolean))];
            links.forEach((url, index) => {
                const link = element("a", "special-info-link", links.length > 1 ? "Открыть материал " + (index + 1) : "Открыть ссылку/материал");
                link.href = url;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                card.append(link);
            });
            if (!links.length) card.append(element("div", "special-info-muted", "Ссылка не указана"));
            list.append(card);
        }
        if (!list.childElementCount) list.append(element("div", "empty-state", "Детали по этому тегу не найдены."));
        target.replaceChildren(head, list);
    }

    window.WmsSpecialInfo = { render };
})();
