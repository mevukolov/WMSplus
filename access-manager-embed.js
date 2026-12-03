(() => {
    window.wmsOppEmbed = {};
    const status = document.createElement("p");
    status.className = "access-manager-status";
    status.setAttribute("role", "status");
    status.textContent = "Проверяем доступ…";
    document.body.prepend(status);

    window.wmsAccessManagerEmbed = (async () => {
        const { data: identity, error: authError } = await supabaseClient.auth.getUser();
        if (authError || !identity?.user) throw new Error("Войдите в WMS+ через профиль сотрудника.");
        const { data, error } = await supabaseClient.rpc("wms_has_extension_access", { p_access: "wms_ext_roles" });
        if (error || data !== true) throw new Error("Для этой страницы нужен доступ «Роли доступа WMS+».");
        document.getElementById("m-fio").readOnly = true;
        status.remove();
        document.documentElement.classList.remove("access-manager-locked");
        return true;
    })().catch((error) => {
        status.textContent = error.message || "Не удалось проверить доступ.";
        return false;
    });
})();
