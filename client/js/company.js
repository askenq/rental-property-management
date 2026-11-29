(() => {
    const element = id => document.getElementById(id);
    const status = element("companyStatus");

    async function load() {
        element("reloadCompany").hidden = true;
        status.dataset.kind = "";
        status.textContent = "Загрузка данных…";
        try {
            const { company, counts, recentProperties } = await apiRequest("/api/company");
            element("companyTitle").textContent = company.name;
            document.querySelectorAll("[data-count]").forEach(metric => {
                metric.textContent = counts[metric.dataset.count];
            });
            element("portfolioRows").innerHTML = recentProperties.map(property => `
                <tr>
                    <td><a href="/company/properties/${property.id}">${escapeHtml(property.name)}</a><small>${escapeHtml(property.address)}</small></td>
                    <td data-label="Статус">${propertyStatusLabel(property.status)}</td>
                    <td data-label="Дверная ручка">${property.lockDevice ? "Привязана" : "Не привязана"}</td>
                </tr>`).join("");
            element("portfolioTable").hidden = recentProperties.length === 0;
            element("emptyPortfolio").hidden = recentProperties.length > 0;
            element("companyContent").hidden = false;
            status.textContent = "";
        } catch (error) {
            status.dataset.kind = "error";
            status.textContent = error.message;
            element("reloadCompany").hidden = false;
        }
    }

    element("reloadCompany").addEventListener("click", load);
    void load();
})();
