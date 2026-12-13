const TenantMsgState = {
    userId: null,
    conversations: [],
    contacts: [],
    activeConvId: null
};

document.addEventListener("DOMContentLoaded", () => {
    initTenantMessages();
});

async function initTenantMessages() {
    const auth = typeof initTenantShell === "function" ? initTenantShell("messages") : null;
    const token = auth?.token || localStorage.getItem("token");
    if (!token) return;

    TenantMsgState.userId = Number(auth?.user?.id || 0);

    const modal = document.getElementById("newChatModal");
    const openModal = () => {
        if (!TenantMsgState.contacts.length) {
            showMsgNotice("Нет доступных контактов (владельца или управляющего) по вашей аренде.", true);
            return;
        }
        modal.hidden = false;
        modal.classList.remove("hidden");
    };
    const closeModal = () => {
        modal.hidden = true;
        modal.classList.add("hidden");
    };
    document.getElementById("newChatBtn")?.addEventListener("click", openModal);
    document.getElementById("closeNewChatBtn")?.addEventListener("click", closeModal);
    document.getElementById("cancelNewChatBtn")?.addEventListener("click", closeModal);
    modal?.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

    document.getElementById("newChatForm")?.addEventListener("submit", (e) => handleCreateChat(e, closeModal));
    document.getElementById("tenantChatForm")?.addEventListener("submit", handleSendMessage);

    await Promise.all([loadAllowedContacts(token), loadConversations(token)]);
}

async function loadAllowedContacts(token) {
    try {
        const res = await fetch("/api/messages/users", {
            headers: { Authorization: `Bearer ${token}` }
        });
        if (res.status === 401) return logout();
        const data = await res.json();
        TenantMsgState.contacts = Array.isArray(data.users) ? data.users : [];
        const select = document.getElementById("chatRecipientSelect");
        if (select) {
            select.innerHTML = TenantMsgState.contacts.length
                ? TenantMsgState.contacts.map((u) => `<option value="${u.id}">${escapeHtml(u.name)} (${escapeHtml(getRoleName(u.role))})</option>`).join("")
                : `<option value="">Нет доступных контактов</option>`;
        }
    } catch (error) {
        console.error(error);
    }
}

async function loadConversations(token = localStorage.getItem("token")) {
    try {
        const res = await fetch("/api/messages", {
            headers: { Authorization: `Bearer ${token}` }
        });
        if (res.status === 401) return logout();
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Не удалось загрузить диалоги");

        TenantMsgState.conversations = Array.isArray(data.conversations) ? data.conversations : [];
        document.getElementById("convCountLabel").textContent = `${TenantMsgState.conversations.length} диалогов`;
        renderConversations();

        if (!TenantMsgState.activeConvId && TenantMsgState.conversations.length) {
            await openConversation(TenantMsgState.conversations[0].id);
        }
    } catch (error) {
        showMsgNotice(error.message || "Ошибка загрузки диалогов", true);
    }
}

function renderConversations() {
    const list = document.getElementById("tenantConversationsList");
    if (!list) return;

    if (!TenantMsgState.conversations.length) {
        list.innerHTML = `<div class="empty-state">У вас пока нет сообщений</div>`;
        return;
    }

    list.innerHTML = TenantMsgState.conversations.map((conv) => {
        const peers = (conv.participants || []).filter((p) => Number(p.id) !== TenantMsgState.userId);
        const title = conv.title || peers.map((p) => p.name).join(", ") || "Диалог";
        const last = conv.lastMessage?.content || "Нет сообщений";
        const active = Number(conv.id) === Number(TenantMsgState.activeConvId);
        return `
            <button type="button" class="conversation-item${active ? " active" : ""}" data-conv-id="${conv.id}">
                <div class="conversation-avatar">${escapeHtml(getInitials(title))}</div>
                <div class="conversation-meta">
                    <div class="conversation-top">
                        <strong>${escapeHtml(title)}</strong>
                        <span>${conv.lastMessage?.createdAt ? tenantFormatDateTime(conv.lastMessage.createdAt) : ""}</span>
                    </div>
                    <p>${escapeHtml(last)}</p>
                </div>
            </button>
        `;
    }).join("");

    list.querySelectorAll("[data-conv-id]").forEach((btn) => {
        btn.addEventListener("click", () => openConversation(Number(btn.dataset.convId)));
    });
}

async function openConversation(convId) {
    const token = localStorage.getItem("token");
    TenantMsgState.activeConvId = Number(convId);
    renderConversations();

    const conv = TenantMsgState.conversations.find((c) => Number(c.id) === Number(convId));
    const peers = (conv?.participants || []).filter((p) => Number(p.id) !== TenantMsgState.userId);
    const title = conv?.title || peers.map((p) => `${p.name} (${getRoleName(p.role)})`).join(", ") || "Диалог";

    document.getElementById("tenantChatTitle").textContent = title;
    document.getElementById("tenantChatSubtitle").textContent = "Переписка по объекту недвижимости";
    document.getElementById("tenantChatForm").hidden = false;

    const msgBox = document.getElementById("tenantChatMessages");
    msgBox.innerHTML = `<div class="empty-state">Загрузка сообщений...</div>`;

    try {
        const res = await fetch(`/api/messages/conversations/${Number(convId)}`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        if (res.status === 401) return logout();
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Не удалось загрузить сообщения");

        const messages = Array.isArray(data.messages) ? data.messages : [];
        if (!messages.length) {
            msgBox.innerHTML = `<div class="empty-state">Сообщений пока нет. Напишите первым!</div>`;
        } else {
            msgBox.innerHTML = messages.map((m) => {
                const own = Number(m.sender?.id || m.senderId) === TenantMsgState.userId;
                return `
                    <div class="message-row${own ? " own" : ""}">
                        <div class="message-bubble">
                            <div class="message-sender">${escapeHtml(m.sender?.name || "Пользователь")} · ${escapeHtml(getRoleName(m.sender?.role || ""))}</div>
                            <div class="message-text">${escapeHtml(m.content)}</div>
                            <div class="message-time">${tenantFormatDateTime(m.createdAt)}</div>
                        </div>
                    </div>
                `;
            }).join("");
            msgBox.scrollTop = msgBox.scrollHeight;
        }

        fetch(`/api/messages/conversations/${Number(convId)}/read`, {
            method: "PATCH",
            headers: { Authorization: `Bearer ${token}` }
        }).catch(() => {});
    } catch (error) {
        msgBox.innerHTML = `<div class="empty-state">${escapeHtml(error.message || "Ошибка загрузки")}</div>`;
    }
}

async function handleSendMessage(event) {
    event.preventDefault();
    if (!TenantMsgState.activeConvId) return;
    const token = localStorage.getItem("token");
    const input = document.getElementById("tenantChatInput");
    const btn = document.getElementById("tenantChatSendBtn");
    const content = input.value.trim();
    if (!content) return;

    btn.disabled = true;
    try {
        const res = await fetch(`/api/messages/conversations/${TenantMsgState.activeConvId}`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ content })
        });
        if (res.status === 401) return logout();
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Не удалось отправить сообщение");

        input.value = "";
        await openConversation(TenantMsgState.activeConvId);
        await loadConversations(token);
    } catch (error) {
        showMsgNotice(error.message || "Ошибка отправки сообщения", true);
    } finally {
        btn.disabled = false;
    }
}

async function handleCreateChat(event, onSuccess) {
    event.preventDefault();
    const token = localStorage.getItem("token");
    const recipientId = Number(document.getElementById("chatRecipientSelect").value);
    const firstMessage = document.getElementById("chatFirstMessage").value.trim();
    const btn = document.getElementById("submitNewChatBtn");
    if (!recipientId || !firstMessage) return;

    btn.disabled = true;
    try {
        const res = await fetch("/api/messages/conversations", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
                participantIds: [recipientId],
                firstMessage
            })
        });
        if (res.status === 401) return logout();
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Не удалось создать диалог");

        document.getElementById("newChatForm").reset();
        onSuccess();
        await loadConversations(token);
        if (data.conversation?.id) {
            await openConversation(data.conversation.id);
        }
    } catch (error) {
        showMsgNotice(error.message || "Ошибка создания диалога", true);
    } finally {
        btn.disabled = false;
    }
}

function showMsgNotice(message, isError = false) {
    const el = document.getElementById("tenantMessage");
    if (!el) return;
    el.textContent = message;
    el.classList.toggle("error", isError);
    el.hidden = false;
}
