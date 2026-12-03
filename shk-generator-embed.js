(() => {
    window.wmsOppEmbed = {};
    const status = document.createElement("p");
    status.className = "wms-shk-generator-status";
    status.setAttribute("role", "status");
    status.textContent = "Проверяем доступ…";
    document.body.prepend(status);

    window.wmsShkGeneratorEmbed = (async () => {
        const { data: identity, error: authError } = await supabaseClient.auth.getUser();
        if (authError || !identity?.user) throw new Error("Войдите в WMS+ через профиль сотрудника.");
        const { data: user, error } = await supabaseClient.from("users")
            .select("id,accesses,user_wh_id").eq("auth_uid", identity.user.id).maybeSingle();
        if (error) throw new Error("Не удалось проверить доступ. Откройте страницу ещё раз.");
        if (!Array.isArray(user?.accesses) || !user.accesses.includes("wms_ext_shk_generator")) {
            throw new Error("Для этой страницы нужен доступ «Генератор ШК».");
        }
        status.remove();
        document.documentElement.classList.remove("wms-shk-generator-locked");
        return user;
    })().catch((error) => {
        status.textContent = error.message || "Не удалось проверить доступ.";
        return null;
    });
})();
