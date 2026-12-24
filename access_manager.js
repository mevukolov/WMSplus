(function () {
    const EXTENDED_MENU_ACCESS_CODE = "extended_menu";
    const EXTENSION_ACCESS_GROUPS = [
        ["Страницы расширения", [
            ["wms_ext_tasks", "Задачи ОПП"],
            ["wms_ext_roles", "Роли доступа WMS+"],
            ["wms_ext_shk_generator", "Генератор ШК"],
        ]],
        ["Функции расширения", [
            ["wms_ext_search", "Поиск по ШК"],
            ["wms_ext_history", "События WMS+ в истории товара"],
            ["wms_ext_task_status", "Статус задачи в истории товара"],
            ["wms_ext_notifications", "Уведомления"],
            ["wms_ext_feed", "Лента без ШК"],
            ["wms_ext_shift", "Пульс смены"],
        ]],
    ];
    const extensionNames = new Map(EXTENSION_ACCESS_GROUPS.flatMap(([, accesses]) => accesses));
    // Mobile functions use the very same public.users.accesses array as
    // desktop pages.  Keeping these codes here (rather than adding fake rows
    // to public.pages) makes the two application contours explicit in SCUD.
    const MOBILE_ACCESS_GROUP = [
        { code: "mobile_app", name: "Доступ к мобильному приложению", note: "Вход в мобильный контур WMS+" },
        { code: "mobile_problem_item", name: "Проблемный товар", note: "Без ШК, 2 ШК и пустая упаковка" },
        { code: "mobile_inventory", name: "Инвентаризация", note: "Проверка коробов «Без ШК» по полкам" },
        { code: "mobile_violations", name: "Нарушения", note: "Список нарушителей, закрепления и беседы" },
        { code: "mobile_separations", name: "Разделения", note: "Заявки на проверку разделений и списаний" },
        { code: "mobile_oprr", name: "ОПРР", note: "Меню ОПРР и статистика движения ТС" },
        { code: "mobile_server_auth", name: "Авторизация сервера", note: "Запросы на повторный вход в отчёты WB" },
        { code: "mobile_passes", name: "Печать пропусков", note: "Раздел печати пропусков" },
    ];
    const EDGE_FUNCTION_URL = "https://bgphllmzmlwurfnbagho.supabase.co/functions/v1/admin-manage-employee";

    if (typeof supabaseClient === "undefined") {
        console.error("supabaseClient missing — ui.js must be loaded first");
    }

    // DOM
    const tbody = document.getElementById("users-tbody");
    const btnAdd = document.getElementById("btn-add-user");

    // Modal
    const modal = document.getElementById("user-modal");
    const mTitle = document.getElementById("modal-title");
    const mId = document.getElementById("m-id");
    const mFio = document.getElementById("m-fio");
    const mPass = document.getElementById("m-pass");
    const mSave = document.getElementById("m-save");
    const mCancel = document.getElementById("m-cancel");
    const specialAccessesWrap = document.getElementById("special-accesses");
    const accessGroupsWrap = document.getElementById("access-groups");

    let users = [];
    let pages = [];
    let editModeUserId = null;

    // ===============================================
    // LOAD USERS
    // ===============================================

    async function loadUsers() {
        const { data, error } = await supabaseClient
            .from("users")
            .select("id,fio,accesses")
            .order("id");

        if (error) {
            MiniUI.toast("Ошибка загрузки пользователей", { type: "error" });
            return;
        }

        users = data || [];
        renderUsers();
    }

    // ===============================================
    // LOAD PAGES → GROUPS
    // ===============================================

    async function loadPages() {
        const { data, error } = await supabaseClient
            .from("pages")
            .select("*")
            .order("menu_group", { ascending: true })
            .order("page_name", { ascending: true });

        if (error) {
            console.error(error);
            return;
        }

        pages = data || [];
    }

    // ===============================================
    // RENDER USERS TABLE
    // ===============================================

    function renderUsers() {
        tbody.innerHTML = "";

        users.forEach(u => {
            const tr = document.createElement("tr");

            const accesses = Array.isArray(u.accesses) ? u.accesses : [];
            const labels = window.wmsAccessManagerEmbed
                ? accesses.filter((code) => extensionNames.has(code)).map((code) => extensionNames.get(code))
                : accesses;
            for (const value of [u.id, u.fio || "", labels.join(", ") || "—"]) {
                const cell = tr.insertCell();
                cell.style.padding = "8px";
                cell.textContent = value;
            }
            const actions = tr.insertCell();
            actions.style.padding = "8px";
            actions.style.whiteSpace = "nowrap";
            for (const [action, label, icon] of [["edit", "Редактировать доступы", "✏️"], ["del", "Удалить", "🗑️"]]) {
                if (action === "del" && window.wmsAccessManagerEmbed) continue;
                const button = document.createElement("button");
                button.type = "button";
                button.className = "btn btn-outline";
                button.dataset.id = u.id;
                button.dataset.act = action;
                button.setAttribute("aria-label", label);
                button.textContent = icon;
                button.onclick = handleAction;
                actions.append(button);
            }

            tbody.appendChild(tr);
        });
    }

    // ===============================================
    // OPEN MODAL (NEW / EDIT)
    // ===============================================

    function openModal(editUser = null) {
        modal.classList.remove("hidden");

        if (editUser) {
            editModeUserId = editUser.id;
            mTitle.textContent = "Редактировать пользователя";
            mId.value = editUser.id;
            mId.disabled = true;
            mFio.value = editUser.fio || "";
            mPass.value = "";
            mPass.placeholder = "Оставьте пустым, чтобы не менять";
        } else {
            editModeUserId = null;
            mTitle.textContent = "Новый пользователь";
            mId.value = "";
            mId.disabled = false;
            mFio.value = "";
            mPass.value = "";
            mPass.placeholder = "Пароль";
        }

        buildAccessCheckboxes(editUser ? editUser.accesses || [] : []);
    }

    function closeModal() {
        modal.classList.add("hidden");
    }

    mCancel.onclick = closeModal;

    // ===============================================
    // BUILD ACCESS CHECKBOXES
    // ===============================================

    function buildAccessCheckboxes(activePages = []) {
        accessGroupsWrap.replaceChildren();
        for (const [title, accesses] of EXTENSION_ACCESS_GROUPS) {
            const group = document.createElement("fieldset");
            group.className = "wms-extension-access-group";
            const legend = document.createElement("legend");
            legend.textContent = title;
            group.append(legend);
            for (const [code, name] of accesses) {
                const label = document.createElement("label");
                label.style.display = "block";
                const checkbox = document.createElement("input");
                checkbox.type = "checkbox";
                checkbox.value = code;
                checkbox.checked = activePages.includes(code);
                label.append(checkbox, " ", name);
                group.append(label);
            }
            accessGroupsWrap.append(group);
        }
        if (window.wmsAccessManagerEmbed) return;

        if (specialAccessesWrap) {
            specialAccessesWrap.innerHTML = "";

            const block = document.createElement("div");
            block.style.marginBottom = "8px";

            const title = document.createElement("div");
            title.style.fontWeight = "700";
            title.style.marginBottom = "6px";
            title.textContent = "Специальные доступы";
            block.appendChild(title);

            const label = document.createElement("label");
            label.style.display = "flex";
            label.style.alignItems = "center";
            label.style.gap = "6px";
            label.style.cursor = "pointer";

            const chk = document.createElement("input");
            chk.type = "checkbox";
            chk.value = EXTENDED_MENU_ACCESS_CODE;
            chk.checked = activePages.includes(EXTENDED_MENU_ACCESS_CODE);

            label.appendChild(chk);
            label.appendChild(document.createTextNode("Расширенное боковое меню"));
            block.appendChild(label);

            specialAccessesWrap.appendChild(block);
        }

        const mobileBlock = document.createElement("div");
        mobileBlock.style.marginBottom = "16px";
        const mobileTitle = document.createElement("div");
        mobileTitle.style.fontWeight = "700";
        mobileTitle.style.marginBottom = "6px";
        mobileTitle.textContent = "Мобильный контур";
        mobileBlock.appendChild(mobileTitle);
        MOBILE_ACCESS_GROUP.forEach((access) => {
            const label = document.createElement("label");
            label.style.display = "flex";
            label.style.alignItems = "flex-start";
            label.style.gap = "6px";
            label.style.marginBottom = "6px";
            label.style.cursor = "pointer";

            const chk = document.createElement("input");
            chk.type = "checkbox";
            chk.value = access.code;
            chk.checked = activePages.includes(access.code);
            chk.style.marginTop = "3px";

            const copy = document.createElement("span");
            const name = document.createElement("span");
            name.textContent = access.name;
            copy.appendChild(name);
            if (access.note) {
                const note = document.createElement("small");
                note.textContent = access.note;
                note.style.display = "block";
                note.style.marginTop = "1px";
                note.style.color = "#64748b";
                note.style.fontWeight = "500";
                copy.appendChild(note);
            }

            label.append(chk, copy);
            mobileBlock.appendChild(label);
        });
        accessGroupsWrap.appendChild(mobileBlock);

        const groups = {};

        pages.forEach(p => {
            const g = p.menu_group || "Другое";
            if (!groups[g]) groups[g] = [];
            groups[g].push(p);
        });

        Object.keys(groups).forEach(groupName => {
            const block = document.createElement("div");
            block.style.marginBottom = "16px";

            const title = document.createElement("div");
            title.style.fontWeight = "700";
            title.style.marginBottom = "6px";
            title.textContent = groupName;

            block.appendChild(title);

            groups[groupName].forEach(p => {
                const label = document.createElement("label");
                label.style.display = "flex";
                label.style.alignItems = "center";
                label.style.gap = "6px";
                label.style.marginBottom = "4px";
                label.style.cursor = "pointer";

                const chk = document.createElement("input");
                chk.type = "checkbox";
                chk.value = p.page;
                chk.checked = activePages.includes(p.page);

                label.appendChild(chk);
                label.appendChild(document.createTextNode(p.page_name || p.url));

                block.appendChild(label);
            });

            accessGroupsWrap.appendChild(block);
        });
    }

    // ===============================================
    // ACTIONS (EDIT / DEL)
    // ===============================================

    async function handleAction(e) {
        const id = e.target.dataset.id;
        const act = e.target.dataset.act;

        if (!id) return;

        if (act === "edit") {
            const u = users.find(x => String(x.id) === id);
            if (u) openModal(u);
        }

        if (act === "del") {
            const ok = await MiniUI.confirm("Удалить пользователя?", { title: "Удаление" });
            if (!ok) return;


            const { error } = await supabaseClient
                .from("users")
                .delete()
                .eq("id", id);

            if (error) {
                MiniUI.toast("Ошибка удаления", { type: "error" });
                return;
            }

            MiniUI.toast("Пользователь удалён", { type: "success" });
            await loadUsers();
        }
    }

    // ===============================================
    // SAVE USER (UPSERT)
    // ===============================================

    async function callAdminEndpoint(payload) {
        const { data: sessionData } = await supabaseClient.auth.getSession();
        const token = sessionData?.session?.access_token;
        const res = await fetch(EDGE_FUNCTION_URL, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: "Bearer " + token },
            body: JSON.stringify(payload),
        });
        const result = await res.json().catch(() => ({ ok: false, error: res.statusText }));
        if (!res.ok || !result.ok) throw new Error(result.error || res.statusText);
        return result;
    }

    async function saveUser() {
        const id = mId.value.trim();
        const fio = mFio.value.trim();
        const pass = mPass.value.trim();

        if (!id) {
            MiniUI.toast("ID обязателен", { type: "warning" });
            return;
        }

        const checks = modal.querySelectorAll("#special-accesses input[type=checkbox], #access-groups input[type=checkbox]");
        const accesses = Array.from(checks)
            .filter(ch => ch.checked)
            .map(ch => ch.value);

        if (window.wmsAccessManagerEmbed) {
            if (!editModeUserId) return;
            const { error } = await supabaseClient.rpc("wms_set_extension_access", {
                p_employee_id: String(editModeUserId), p_accesses: accesses,
            });
            if (error) { MiniUI.toast("Ошибка сохранения", { type: "error" }); return; }
            MiniUI.toast("Сохранено", { type: "success" });
            closeModal();
            await loadUsers();
            if (window.parent !== window) window.parent.postMessage({ type: "wmsplus-extension-access-updated" }, "https://wms.wbwh.tech");
            return;
        }

        if (!editModeUserId) {
            if (!pass) {
                MiniUI.toast("Пароль обязателен для нового пользователя", { type: "warning" });
                return;
            }
            try {
                await callAdminEndpoint({ action: "create", id, fio, pass, accesses });
            } catch (e) {
                MiniUI.toast("Ошибка создания: " + e.message, { type: "error" });
                return;
            }
            MiniUI.toast("Сохранено", { type: "success" });
            closeModal();
            await loadUsers();
            return;
        }

        const { error } = await supabaseClient
            .from("users")
            .update({ fio, accesses })
            .eq("id", editModeUserId);

        if (error) {
            MiniUI.toast("Ошибка сохранения", { type: "error" });
            return;
        }

        if (pass) {
            try {
                await callAdminEndpoint({ action: "reset_password", id: editModeUserId, pass });
            } catch (e) {
                MiniUI.toast("Пользователь сохранён, но пароль не сброшен: " + e.message, { type: "error" });
                closeModal();
                await loadUsers();
                return;
            }
        }

        MiniUI.toast("Сохранено", { type: "success" });
        closeModal();
        await loadUsers();
    }

    mSave.onclick = saveUser;

    btnAdd.onclick = () => openModal(null);

    // ===============================================
    // INIT
    // ===============================================

    (async () => {
        if (window.wmsAccessManagerEmbed && !(await window.wmsAccessManagerEmbed)) return;
        if (!window.wmsAccessManagerEmbed) await loadPages();
        await loadUsers();
    })();

})();
