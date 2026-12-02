(() => {
    const metrics = loadWorkspaceBlock("companyMetrics", {
        url: "/api/company/metrics",
        loading: "Загрузка сводки…",
        failure: "Не удалось загрузить сводку компании.",
        render({ counts }) {
            for (const metric of document.querySelectorAll("[data-count]")) {
                metric.textContent = counts[metric.dataset.count].toLocaleString("ru-RU");
            }
        }
    });

    const portfolio = loadWorkspaceBlock("companyPortfolio", {
        url: "/api/company/properties",
        loading: "Загрузка объектов…",
        failure: "Не удалось загрузить объекты компании.",
        render({ recentProperties }) {
            const statusStyles = { AVAILABLE: "available", RENTED: "rented", MAINTENANCE: "maintenance" };
            document.getElementById("portfolioRows").innerHTML = recentProperties.map(property => `
                <tr>
                    <td><a href="/company/properties/${property.id}">${escapeHtml(property.name)}</a><small>${escapeHtml(property.address)}</small></td>
                    <td><span class="workspace-badge" data-status="${statusStyles[property.status] ?? ""}">${propertyStatusLabel(property.status)}</span></td>
                </tr>`).join("");
            document.getElementById("portfolioScroll").hidden = !recentProperties.length;
            document.getElementById("emptyPortfolio").hidden = Boolean(recentProperties.length);
        }
    });
    void metrics();
    void portfolio();
})();
