(() => {
    const element = id => document.getElementById(id);
    const propertyId = Number(location.pathname.replace(/\/$/, "").split("/").at(-1));
    const types = { APARTMENT: "Квартира", HOUSE: "Дом", COMMERCIAL: "Коммерческая недвижимость" };
    const load = loadWorkspaceBlock("propertySection", {
        url: `/api/properties/${propertyId}`,
        loading: "Загрузка объекта…",
        failure: "Не удалось загрузить сведения об объекте.",
        render(property) {
            element("propertyTitle").textContent = property.name;
            element("propertyAddress").textContent = property.address;
            element("propertyAddress").hidden = false;
            element("propertyType").textContent = types[property.type] ?? "—";
            element("occupancy").textContent = propertyStatusLabel(property.status);
            element("propertyArea").textContent = property.area == null ? "—" : `${Number(property.area).toLocaleString("ru-RU")} м²`;
            element("propertyRent").textContent = property.rent == null ? "—" : formatMoney(property.rent);
            const edit = element("editCompanyProperty");
            edit.href = `/pages/properties.html?edit=${propertyId}`;
            edit.hidden = false;
            document.title = `${property.name} — Rental Manager`;
        }
    });
    void load();
})();
