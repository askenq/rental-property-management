let properties = [];

let editingPropertyId = null;

document.addEventListener(
    "DOMContentLoaded",
    function () {

        const propertiesGrid =
            document.getElementById(
                "propertiesGrid"
            );


        if (!propertiesGrid) {
            return;
        }


        if (typeof getToken !== "function") {

            console.error(
                "common.js не загружен."
            );

            return;

        }


        if (!getToken()) {

            window.location.href =
                typeof appUrl === "function"
                    ? appUrl("pages/login.html")
                    : "/pages/login.html";

            return;

        }


        initializePropertiesPage();
        setupViewToggle();

    }
);

function initializePropertiesPage() {

    setupAddButton();

    setupModal();

    setupFilters();

    setupPropertyActions();

    loadProperties();

}

function setupAddButton() {

    const button =
        document.getElementById(
            "addPropertyButton"
        );


    if (!button) {

        console.error(
            "Кнопка addPropertyButton не найдена."
        );

        return;

    }

    if (getSavedUser()?.role === "MANAGER") {
        button.hidden = true;
        return;
    }


    button.addEventListener(
        "click",
        function (event) {

            event.preventDefault();

            console.log(
                "Кнопка добавления нажата"
            );

            openPropertyModal();

        }
    );

}

function setupModal() {

    const modal =
        document.getElementById(
            "propertyModal"
        );


    const closeButton =
        document.getElementById(
            "closeModal"
        );


    const cancelButton =
        document.getElementById(
            "cancelModal"
        );


    const form =
        document.getElementById(
            "propertyForm"
        );


    if (closeButton) {

        closeButton.addEventListener(
            "click",
            function () {

                closePropertyModal();

            }
        );

    }


    if (cancelButton) {

        cancelButton.addEventListener(
            "click",
            function () {

                closePropertyModal();

            }
        );

    }


    if (modal) {

        modal.addEventListener(
            "click",
            function (event) {

                if (
                    event.target ===
                    modal
                ) {

                    closePropertyModal();

                }

            }
        );

    }


    if (form) {
        form.addEventListener("invalid", event => {
            showPropertyFieldError(event.target.id, event.target.validationMessage, false);
        }, true);
        form.addEventListener("input", event => {
            if (event.target.getAttribute("aria-invalid") === "true") clearPropertyFieldError(event.target);
        });

        form.addEventListener(
            "submit",
            handlePropertySubmit
        );

    }


    document.addEventListener(
        "keydown",
        function (event) {

            if (
                event.key === "Escape" &&
                modal?.classList.contains(
                    "active"
                )
            ) {

                closePropertyModal();

            }

        }
    );

}

function setupFilters() {

    const searchInput =
        document.getElementById(
            "propertySearch"
        );


    const statusFilter =
        document.getElementById(
            "propertyStatus"
        );


    const typeFilter =
        document.getElementById(
            "propertyType"
        );


    if (searchInput) {

        searchInput.addEventListener(
            "input",
            renderProperties
        );

    }


    if (statusFilter) {

        statusFilter.addEventListener(
            "change",
            renderProperties
        );

    }


    if (typeFilter) {

        typeFilter.addEventListener(
            "change",
            renderProperties
        );

    }

}

function setupPropertyActions() {

    const grid =
        document.getElementById(
            "propertiesGrid"
        );


    if (!grid) {
        return;
    }


    grid.addEventListener(
        "click",
        function (event) {

            const editButton =
                event.target.closest(
                    ".edit-property"
                );


            const deleteButton =
                event.target.closest(
                    ".delete-property"
                );


            if (editButton) {

                const id =
                    Number(
                        editButton.dataset.id
                    );


                const property =
                    properties.find(
                        item =>
                            Number(
                                item.id
                            ) === id
                    );


                if (property) {

                    openPropertyModal(
                        property
                    );

                }


                return;

            }


            if (deleteButton) {

                const id =
                    Number(
                        deleteButton.dataset.id
                    );


                deletePropertyFromDatabase(
                    id
                );

            }

        }
    );

}

async function loadProperties() {

    const grid =
        document.getElementById(
            "propertiesGrid"
        );


    if (!grid) {
        return;
    }


    grid.innerHTML = `
        <div class="empty-state">

            <h2>
                Загрузка объектов...
            </h2>

            <p>
                Получаем данные из базы данных.
            </p>

        </div>
    `;


    try {

        const result =
            await getProperties();


        if (Array.isArray(result)) {

            properties = result;

        } else if (
            Array.isArray(
                result?.properties
            )
        ) {

            properties =
                result.properties;

        } else {

            properties = [];

        }


        console.log(
            "Объекты загружены:",
            properties
        );


        renderProperties();

        const url = new URL(location.href);
        const editId = Number(url.searchParams.get("edit"));
        const selected = properties.find(property => property.id === editId);
        if (selected) {
            url.searchParams.delete("edit");
            history.replaceState(null, "", url);
            openPropertyModal(selected);
            document.getElementById("propertyName").focus();
        }

    } catch (error) {

        console.error(
            "Ошибка загрузки объектов:",
            error
        );


        grid.innerHTML = `
            <div class="empty-state">

                <h2>
                    Не удалось загрузить объекты
                </h2>

                <p>
                    ${escapeHtml(
                        error.message
                    )}
                </p>

                <button type="button" class="outline-button" id="retryProperties">Повторить</button>
            </div>
        `;
        grid.querySelector("#retryProperties").addEventListener("click", loadProperties);

    }

}

function renderProperties() {

    const grid =
        document.getElementById(
            "propertiesGrid"
        );


    if (!grid) {
        return;
    }


    const searchInput =
        document.getElementById(
            "propertySearch"
        );


    const statusFilter =
        document.getElementById(
            "propertyStatus"
        );


    const typeFilter =
        document.getElementById(
            "propertyType"
        );


    const searchValue =
        searchInput?.value
            .trim()
            .toLowerCase() || "";


    const selectedStatus =
        statusFilter?.value ||
        "all";


    const selectedType =
        typeFilter?.value ||
        "all";


    const filteredProperties =
        properties.filter(
            function (property) {

                const name =
                    String(
                        property.name ||
                        ""
                    ).toLowerCase();


                const address =
                    String(
                        property.address ||
                        ""
                    ).toLowerCase();


                const matchesSearch =
                    name.includes(
                        searchValue
                    ) ||
                    address.includes(
                        searchValue
                    );


                const matchesStatus =
                    selectedStatus ===
                        "all" ||
                    property.status ===
                        selectedStatus;


                const matchesType =
                    selectedType ===
                        "all" ||
                    property.type ===
                        selectedType;


                return (
                    matchesSearch &&
                    matchesStatus &&
                    matchesType
                );

            }
        );


    grid.innerHTML = "";


    if (
        filteredProperties.length ===
        0
    ) {

        grid.innerHTML = `
            <div class="empty-state">

                <h2>
                    Объекты не найдены
                </h2>

                <p>
                    Измените параметры поиска
                    или добавьте новый объект.
                </p>

            </div>
        `;

        updateStatistics();

        return;

    }


    filteredProperties.forEach(
        function (property) {

            const card =
                createPropertyCard(
                    property
                );


            grid.appendChild(card);

        }
    );


    updateStatistics();

}

function createPropertyCard(
    property
) {

    const article =
        document.createElement(
            "article"
        );


    article.className =
        "property-card";


    const status =
        getStatusInfo(
            property.status
        );


    const type =
        String(
            property.type || ""
        ).toUpperCase();

    const tenantName =
        property.tenant?.fullName ||
        property.tenantName ||
        "Нет арендатора";


    const photos = {
        APARTMENT: [
            "https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=800&q=80",
            "https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=800&q=80",
            "https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=80"
        ],
        HOUSE: [
            "https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=800&q=80",
            "https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=800&q=80",
            "https://images.unsplash.com/photo-1600585154526-990dced4db0d?auto=format&fit=crop&w=800&q=80"
        ],
        COMMERCIAL: [
            "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=800&q=80",
            "https://images.unsplash.com/photo-1497366811353-6870744d04b2?auto=format&fit=crop&w=800&q=80"
        ]
    };

    const photoSet = photos[type] || photos.APARTMENT;
    const photoUrl = photoSet[Math.abs(Number(property.id) || 0) % photoSet.length];

    let imageClass = "image-sage";

    if (type === "HOUSE") {
        imageClass = "image-terracotta";
    }

    if (type === "COMMERCIAL") {
        imageClass = "image-ochre";
    }

    const image = `<img class="property-photo" src="${photoUrl}" alt="" loading="lazy" onerror="this.style.display='none'">`;
    const propertyName = escapeHtml(property.name);
    const owner = getSavedUser()?.role === "OWNER";
    const propertyTitle = getSavedUser()?.company
        ? `<a class="property-detail-link" href="/company/properties/${property.id}">${propertyName}</a>`
        : propertyName;

    article.innerHTML = `

        <div
            class="property-card-image ${imageClass}"
        >

            ${image}

            <span
                class="card-status ${status.className}"
            >
                ${status.text}
            </span>

        </div>


        <div
            class="property-card-content"
        >

            <div
                class="property-card-title"
            >

                <div>

                    <h2>
                        ${propertyTitle}
                    </h2>

                    <p>
                        ${escapeHtml(
                            property.address
                        )}
                    </p>

                </div>


                <div
                    class="property-actions"
                >

                    <button
                        type="button"
                        class="more-button edit-property"
                        data-id="${property.id}"
                        title="Редактировать"
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                    </button>


                    ${owner ? `<button
                        type="button"
                        class="more-button"
                        data-property-manager="${property.id}"
                        aria-label="Назначения управляющего"
                        title="Назначения управляющего"
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="7" r="4"/><path d="M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2m1-12h5m-2.5-2.5v5"/></svg>
                    </button>
                    <button
                        type="button"
                        class="more-button delete-property"
                        data-id="${property.id}"
                        title="Удалить"
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                    </button>` : ""}

                </div>

            </div>


            <div
                class="property-type"
            >
                ${getPropertyTypeName(
                    property.type
                )}
            </div>


            <div
                class="property-details"
            >

                <span>
                    ${property.area ?? 0} м²
                </span>

                <span>
                    ${property.rooms ?? 0} комнат
                </span>

                <span>
                    ${property.floor ?? 0} этаж
                </span>

            </div>


            <div
                class="property-card-footer"
            >

                <div>

                    <small>
                        Арендатор
                    </small>

                    <strong>
                        ${escapeHtml(
                            tenantName
                        )}
                    </strong>

                </div>


                <div
                    class="property-rent"
                >

                    <small>
                        Аренда
                    </small>

                    <strong>
                        ${formatMoney(
                            property.rent
                        )}
                    </strong>

                </div>

            </div>

        </div>

    `;


    return article;

}

function getStatusInfo(
    status
) {

    const statuses = {

        RENTED: {
            text: "Сдана",
            className: "rented"
        },

        AVAILABLE: {
            text: "Свободна",
            className: "available"
        },

        MAINTENANCE: {
            text: "Обслуживание",
            className: "maintenance"
        }

    };


    return (
        statuses[status] || {
            text:
                status ||
                "Не указан",

            className: ""
        }
    );

}

function getPropertyTypeName(
    type
) {

    const types = {

        APARTMENT:
            "Квартира",

        HOUSE:
            "Дом",

        COMMERCIAL:
            "Коммерческая недвижимость"

    };


    return (
        types[type] ||
        type ||
        "Не указан"
    );

}

function updateStatistics() {

    const total =
        properties.length;


    const rented =
        properties.filter(
            function (property) {

                return (
                    property.status ===
                    "RENTED"
                );

            }
        ).length;


    const available =
        properties.filter(
            function (property) {

                return (
                    property.status ===
                    "AVAILABLE"
                );

            }
        ).length;


    const potentialIncome =
        properties
            .filter(
                function (property) {

                    return (
                        property.status ===
                            "RENTED" ||
                        property.status ===
                            "AVAILABLE"
                    );

                }
            )
            .reduce(
                function (
                    sum,
                    property
                ) {

                    return (
                        sum +
                        Number(
                            property.rent ||
                            0
                        )
                    );

                },
                0
            );


    setText(
        "totalProperties",
        total
    );


    setText(
        "rentedProperties",
        rented
    );


    setText(
        "availableProperties",
        available
    );


    setText(
        "potentialIncome",
        formatMoney(
            potentialIncome
        )
    );

}

function openPropertyModal(
    property = null
) {

    const modal =
        document.getElementById(
            "propertyModal"
        );


    const form =
        document.getElementById(
            "propertyForm"
        );


    if (!modal || !form) {

        console.error(
            "Модальное окно или форма не найдены."
        );

        return;

    }


    editingPropertyId =
        property
            ? property.id
            : null;


    const title =
        document.getElementById(
            "modalTitle"
        );


    const saveButton =
        document.getElementById(
            "savePropertyButton"
        );


    clearFormMessage();


    if (property) {

        if (title) {

            title.textContent =
                "Редактировать объект";

        }


        setValue(
            "propertyName",
            property.name
        );


        setValue(
            "propertyAddress",
            property.address
        );


        setValue(
            "propertyTypeInput",
            property.type
        );


        setValue(
            "propertyStatusInput",
            property.status
        );


        setValue(
            "propertyRooms",
            property.rooms
        );


        setValue(
            "propertyArea",
            property.area
        );


        setValue(
            "propertyFloor",
            property.floor
        );


        setValue(
            "propertyRent",
            property.rent
        );


        if (saveButton) {

            saveButton.textContent =
                "Сохранить изменения";

        }

    } else {

        form.reset();


        if (title) {

            title.textContent =
                "Добавить объект";

        }


        setValue(
            "propertyTypeInput",
            "APARTMENT"
        );


        setValue(
            "propertyStatusInput",
            "AVAILABLE"
        );


        if (saveButton) {

            saveButton.textContent =
                "Сохранить";

        }

    }


    modal.classList.add(
        "active"
    );


    modal.setAttribute(
        "aria-hidden",
        "false"
    );


    setTimeout(
        function () {

            document
                .getElementById(
                    "propertyName"
                )
                ?.focus();

        },
        50
    );

}

function closePropertyModal() {

    const modal =
        document.getElementById(
            "propertyModal"
        );


    const form =
        document.getElementById(
            "propertyForm"
        );


    if (modal) {

        modal.classList.remove(
            "active"
        );


        modal.setAttribute(
            "aria-hidden",
            "true"
        );

    }


    if (form) {

        form.reset();

    }


    editingPropertyId =
        null;


    clearFormMessage();

}

async function handlePropertySubmit(
    event
) {

    event.preventDefault();


    clearFormMessage();


    const name =
        getValue(
            "propertyName"
        ).trim();


    const address =
        getValue(
            "propertyAddress"
        ).trim();


    const type =
        getValue(
            "propertyTypeInput"
        );


    const status =
        getValue(
            "propertyStatusInput"
        );


    const rooms =
        Number(
            getValue(
                "propertyRooms"
            )
        );


    const area =
        Number(
            getValue(
                "propertyArea"
            )
        );


    const floor =
        Number(
            getValue(
                "propertyFloor"
            )
        );


    const rent =
        Number(
            getValue(
                "propertyRent"
            )
        );


    if (!name) {

        showPropertyFieldError("propertyName",
            "Введите название объекта."
        );

        return;

    }


    if (!address) {

        showPropertyFieldError("propertyAddress",
            "Введите адрес объекта."
        );

        return;

    }


    if (!type) {

        showPropertyFieldError("propertyTypeInput",
            "Выберите тип объекта."
        );

        return;

    }


    if (!status) {

        showPropertyFieldError("propertyStatusInput",
            "Выберите статус объекта."
        );

        return;

    }


    if (
        Number.isNaN(rooms) ||
        rooms < 0
    ) {

        showPropertyFieldError("propertyRooms",
            "Введите корректное количество комнат."
        );

        return;

    }


    if (
        Number.isNaN(area) ||
        area <= 0
    ) {

        showPropertyFieldError("propertyArea",
            "Введите корректную площадь."
        );

        return;

    }


    if (
        Number.isNaN(floor) ||
        floor < 0
    ) {

        showPropertyFieldError("propertyFloor",
            "Введите корректный этаж."
        );

        return;

    }


    if (
        Number.isNaN(rent) ||
        rent < 0
    ) {

        showPropertyFieldError("propertyRent",
            "Введите корректную арендную плату."
        );

        return;

    }


    const propertyData = {

        name,

        address,

        type,

        status,

        rooms,

        area,

        floor,

        rent

    };


    const saveButton =
        document.getElementById(
            "savePropertyButton"
        );


    const isEditing =
        editingPropertyId !==
        null;


    try {

        if (saveButton) {

            saveButton.disabled =
                true;

            saveButton.textContent =
                "Сохранение...";

        }


        console.log(
            "Отправляем объект:",
            propertyData
        );


        if (isEditing) {

            await updateProperty(
                editingPropertyId,
                propertyData
            );

        } else {

            await createProperty(
                propertyData
            );

        }


        closePropertyModal();


        await loadProperties();

    } catch (error) {

        console.error(
            "Ошибка сохранения объекта:",
            error
        );


        showFormMessage(
            error.message ||
            "Не удалось сохранить объект."
        );

    } finally {

        if (saveButton) {

            saveButton.disabled =
                false;

            saveButton.textContent =
                isEditing
                    ? "Сохранить изменения"
                    : "Сохранить";

        }

    }

}

async function deletePropertyFromDatabase(
    id
) {

    const property =
        properties.find(
            function (item) {

                return (
                    Number(item.id) ===
                    Number(id)
                );

            }
        );


    if (!property) {
        return;
    }


    const confirmed =
        window.confirm(
            `Удалить объект "${property.name}"?`
        );


    if (!confirmed) {
        return;
    }


    try {

        await deleteProperty(
            id
        );


        await loadProperties();

    } catch (error) {

        console.error(
            "Ошибка удаления:",
            error
        );


        alert(
            error.message ||
            "Не удалось удалить объект."
        );

    }

}

function getValue(id) {

    const element =
        document.getElementById(id);


    return element
        ? element.value
        : "";

}


function setValue(
    id,
    value
) {

    const element =
        document.getElementById(id);


    if (element) {

        element.value =
            value ?? "";

    }

}


function setText(
    id,
    value
) {

    const element =
        document.getElementById(id);


    if (element) {

        element.textContent =
            value;

    }

}


function clearFormMessage() {
    for (const field of document.querySelectorAll('#propertyForm [aria-invalid="true"]')) {
        clearPropertyFieldError(field);
    }

    const message =
        document.getElementById(
            "propertyFormMessage"
        );


    if (message) {

        message.textContent =
            "";

        message.className =
            "form-message";

    }

}

function clearPropertyFieldError(field) {
    document.getElementById(`${field.id}Error`)?.remove();
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-describedby");
}

function showPropertyFieldError(id, text, focus = true) {
    const field = document.getElementById(id);
    let message = document.getElementById(`${id}Error`);
    if (!message) {
        message = document.createElement("span");
        message.id = `${id}Error`;
        message.className = "property-field-error";
        message.setAttribute("role", "alert");
        field.after(message);
    }
    message.textContent = text;
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", message.id);
    if (focus) field.focus();
}

function showFormMessage(
    text
) {

    const message =
        document.getElementById(
            "propertyFormMessage"
        );


    if (message) {

        message.textContent =
            text;

        message.className =
            "form-message error";

    }

}


function formatMoney(
    value
) {

    return (
        new Intl.NumberFormat(
            "ru-RU"
        ).format(
            Number(value) || 0
        ) +
        " ₽"
    );

}


function escapeHtml(
    value
) {

    const div =
        document.createElement(
            "div"
        );


    div.textContent =
        value ?? "";


    return div.innerHTML;

}
function setupViewToggle() {
    const grid = document.getElementById("propertiesGrid");
    const gridBtn = document.getElementById("viewGridBtn");
    const listBtn = document.getElementById("viewListBtn");
    if (!grid || !gridBtn || !listBtn) return;

    const applyMode = (mode) => {
        const isList = mode === "list";
        grid.classList.toggle("view-list", isList);
        gridBtn.classList.toggle("active", !isList);
        listBtn.classList.toggle("active", isList);
        localStorage.setItem("rm_properties_view", mode);
    };

    applyMode(localStorage.getItem("rm_properties_view") || "grid");

    gridBtn.addEventListener("click", () => applyMode("grid"));
    listBtn.addEventListener("click", () => applyMode("list"));
}
