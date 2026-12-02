(() => {
    const sidebar = document.querySelector("[data-workspace]");
    if (!sidebar) return;

    const toggle = sidebar.querySelector(".workspace-menu-toggle");
    const closeMenu = bindApplicationMenu(sidebar, toggle);
    sidebar.querySelector(".workspace-signout").addEventListener("click", logout);

    const nav = sidebar.querySelector(".workspace-nav");
    if (location.pathname.toLowerCase().replace(/\/+$/, "") !== "/admin") return;

    const workspace = document.getElementById("workspace");
    const sections = new Map([...workspace.querySelectorAll("[data-admin-section]")].map(section => [`#${section.id}`, section]));
    if (!sections.size) return;

    function showSection() {
        const section = sections.get(location.hash) ?? sections.get("#usersSection");
        for (const panel of sections.values()) panel.hidden = section !== panel;
        workspace.dataset.adminReady = "true";
        for (const link of nav.querySelectorAll("a[href]")) {
            if (link.hash === `#${section.id}`) link.setAttribute("aria-current", "location");
            else link.removeAttribute("aria-current");
        }
        window.dispatchEvent(new CustomEvent("workspace:section", { detail: section.id }));
        return section;
    }

    window.addEventListener("hashchange", showSection);
    window.addEventListener("popstate", showSection);
    nav.addEventListener("click", event => {
        const link = event.target.closest("a[href]");
        if (!link || !sections.has(link.hash)
            || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

        event.preventDefault();
        if (link.hash !== location.hash) history.pushState(null, "", link.href);
        const section = showSection();
        closeMenu();
        window.scrollTo({ top: 0, behavior: "instant" });
        if (event.detail === 0) {
            const heading = section.querySelector("h2");
            heading.tabIndex = -1;
            heading.focus({ preventScroll: true });
        }
    });
    showSection();
})();
