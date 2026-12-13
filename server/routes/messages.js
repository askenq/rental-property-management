import { Router } from "express";

export default function createMessagesRouter(
    prisma,
    authenticateToken
) {
    const router = Router();

    router.use(authenticateToken, (req, res, next) => {
        if (req.user.company || req.user.role === "ADMIN") return res.status(403).json({ message: "Сообщения доступны в личном кабинете" });
        next();
    });

    async function getParticipant(conversationId, userId) {
        return prisma.conversationParticipant.findFirst({
            where: {
                conversationId,
                userId
            }
        });
    }

    async function getAllowedTenantContactIds(userId) {
        const [contracts, tenants] = await Promise.all([
            prisma.contract.findMany({
                where: { tenant: { userId } },
                select: {
                    ownerId: true,
                    property: { select: { managerId: true } }
                }
            }),
            prisma.tenant.findMany({
                where: { userId },
                select: {
                    ownerId: true,
                    properties: { select: { managerId: true } }
                }
            })
        ]);

        const ids = new Set();
        for (const c of contracts) {
            if (c.ownerId) ids.add(c.ownerId);
            if (c.property?.managerId) ids.add(c.property.managerId);
        }
        for (const t of tenants) {
            if (t.ownerId) ids.add(t.ownerId);
            for (const p of t.properties || []) {
                if (p.managerId) ids.add(p.managerId);
            }
        }
        ids.delete(userId);
        return [...ids];
    }

    async function getAllowedPortfolioContactIds(user) {
        const propWhere = user.role === "MANAGER"
            ? { managerId: user.id }
            : { ownerId: user.id };
        const [properties, contracts] = await Promise.all([
            prisma.property.findMany({
                where: propWhere,
                select: {
                    ownerId: true,
                    managerId: true,
                    tenant: { select: { userId: true } }
                }
            }),
            prisma.contract.findMany({
                where: user.role === "MANAGER" ? { property: { managerId: user.id } } : { ownerId: user.id },
                select: {
                    ownerId: true,
                    tenant: { select: { userId: true } }
                }
            })
        ]);

        const ids = new Set();
        for (const p of properties) {
            if (p.ownerId) ids.add(p.ownerId);
            if (p.managerId) ids.add(p.managerId);
            if (p.tenant?.userId) ids.add(p.tenant.userId);
        }
        for (const c of contracts) {
            if (c.ownerId) ids.add(c.ownerId);
            if (c.tenant?.userId) ids.add(c.tenant.userId);
        }
        ids.delete(Number(user.userId));
        return [...ids];
    }

    router.get("/", async (req, res) => {
        try {
            const userId = Number(req.user.userId);

            const participants =
                await prisma.conversationParticipant.findMany({
                    where: { userId },
                    include: {
                        conversation: {
                            include: {
                                participants: {
                                    include: {
                                        user: {
                                            select: {
                                                id: true,
                                                name: true,
                                                role: true
                                            }
                                        }
                                    }
                                },
                                messages: {
                                    orderBy: { createdAt: "desc" },
                                    take: 1,
                                    include: {
                                        sender: {
                                            select: {
                                                id: true,
                                                name: true
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                });

            const conversations = (await Promise.all(
                participants.map(async (participant) => {
                    const conversation = participant.conversation;
                    const lastMessage = conversation.messages[0] || null;

                    const unreadCount = await prisma.message.count({
                        where: {
                            conversationId: conversation.id,
                            senderId: { not: userId },
                            deletedAt: null,
                            ...(participant.lastReadAt
                                ? { createdAt: { gt: participant.lastReadAt } }
                                : {})
                        }
                    });

                    return {
                        id: conversation.id,
                        title: conversation.title,
                        createdAt: conversation.createdAt,
                        updatedAt: conversation.updatedAt,
                        participants: conversation.participants.map((item) => ({
                            id: item.user.id,
                            name: item.user.name,
                            role: item.user.role
                        })),
                        lastMessage: lastMessage
                            ? {
                                id: lastMessage.id,
                                content: lastMessage.deletedAt ? "Сообщение удалено" : lastMessage.content,
                                type: lastMessage.type,
                                createdAt: lastMessage.createdAt,
                                sender: lastMessage.sender
                            }
                            : null,
                        unreadCount
                    };
                })
            )).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

            res.json({ conversations });
        } catch (error) {
            console.error("Ошибка получения диалогов:", error);
            res.status(500).json({
                message: "Не удалось загрузить диалоги"
            });
        }
    });

    router.post("/conversations", async (req, res) => {
        try {
            const userId = Number(req.user.userId);
            const { participantIds, title, firstMessage } = req.body;

            if (
                !Array.isArray(participantIds) ||
                participantIds.length === 0
            ) {
                return res.status(400).json({
                    message: "Укажите участников диалога"
                });
            }

            const ids = [
                ...new Set(
                    participantIds
                        .map(Number)
                        .filter((id) => Number.isInteger(id) && id > 0)
                )
            ].filter((id) => id !== userId);

            if (ids.length === 0) {
                return res.status(400).json({
                    message: "Выберите другого пользователя"
                });
            }

            if (req.user.role === "TENANT") {
                const allowedIds = await getAllowedTenantContactIds(userId);
                const allowedSet = new Set(allowedIds);
                if (!ids.every((id) => allowedSet.has(id))) {
                    return res.status(403).json({
                        message: "Арендатор может переписываться только с владельцем или управляющим своего объекта"
                    });
                }
            } else if (req.user.role === "OWNER" || req.user.role === "MANAGER") {
                const allowedIds = await getAllowedPortfolioContactIds(req.user);
                const allowedSet = new Set(allowedIds);
                if (!ids.every((id) => allowedSet.has(id))) {
                    return res.status(403).json({
                        message: "Можно переписываться только с участниками ваших объектов"
                    });
                }
            }

            const users = await prisma.user.findMany({
                where: { id: { in: ids }, workspace: null, companyId: null, role: { not: "ADMIN" } },
                select: { id: true }
            });

            if (users.length !== ids.length) {
                return res.status(400).json({
                    message: "Один или несколько пользователей не найдены"
                });
            }

            const conversation = await prisma.$transaction(async (tx) => {
                const created = await tx.conversation.create({
                    data: {
                        title: typeof title === "string" && title.trim()
                            ? title.trim().slice(0, 150)
                            : null,
                        participants: {
                            create: [
                                { userId },
                                ...ids.map((id) => ({ userId: id }))
                            ]
                        }
                    }
                });

                if (
                    typeof firstMessage === "string" &&
                    firstMessage.trim()
                ) {
                    await tx.message.create({
                        data: {
                            conversationId: created.id,
                            senderId: userId,
                            content: firstMessage.trim().slice(0, 10000)
                        }
                    });

                    await tx.conversation.update({
                        where: { id: created.id },
                        data: { updatedAt: new Date() }
                    });
                }

                return tx.conversation.findUnique({
                    where: { id: created.id },
                    include: {
                        participants: {
                            include: {
                                user: {
                                    select: {
                                        id: true,
                                        name: true,
                                        role: true
                                    }
                                }
                            }
                        },
                        messages: {
                            orderBy: { createdAt: "asc" },
                            include: {
                                sender: {
                                    select: {
                                        id: true,
                                        name: true
                                    }
                                }
                            }
                        }
                    }
                });
            });

            res.status(201).json({
                message: "Диалог создан",
                conversation
            });
        } catch (error) {
            console.error("Ошибка создания диалога:", error);
            res.status(500).json({
                message: "Не удалось создать диалог"
            });
        }
    });

    router.get("/conversations/:id", async (req, res) => {
        try {
            const conversationId = Number(req.params.id);
            const userId = Number(req.user.userId);

            if (!Number.isInteger(conversationId) || conversationId <= 0) {
                return res.status(400).json({
                    message: "Некорректный ID диалога"
                });
            }

            const participant = await getParticipant(conversationId, userId);

            if (!participant) {
                return res.status(404).json({
                    message: "Диалог не найден"
                });
            }

            const afterId = Number(req.query.afterId);
            const whereClause = Number.isInteger(afterId) && afterId > 0
                ? { conversationId, id: { gt: afterId } }
                : { conversationId };

            const [messages, participants] = await Promise.all([
                prisma.message.findMany({
                    where: whereClause,
                    orderBy: { createdAt: "asc" },
                    include: {
                        sender: {
                            select: {
                                id: true,
                                name: true,
                                role: true
                            }
                        }
                    }
                }),
                prisma.conversationParticipant.findMany({
                    where: { conversationId },
                    select: {
                        userId: true,
                        lastReadAt: true
                    }
                })
            ]);

            const safeMessages = messages.map(m => m.deletedAt ? { ...m, content: "" } : m);
            res.json({ messages: safeMessages, participants });
        } catch (error) {
            console.error("Ошибка получения сообщений:", error);
            res.status(500).json({
                message: "Не удалось загрузить сообщения"
            });
        }
    });

    router.post("/conversations/:id", async (req, res) => {
        try {
            const conversationId = Number(req.params.id);
            const userId = Number(req.user.userId);
            const content = typeof req.body.content === "string"
                ? req.body.content.trim()
                : "";

            if (!Number.isInteger(conversationId) || conversationId <= 0) {
                return res.status(400).json({
                    message: "Некорректный ID диалога"
                });
            }

            if (!content) {
                return res.status(400).json({
                    message: "Введите текст сообщения"
                });
            }

            if (content.length > 10000) {
                return res.status(400).json({
                    message: "Сообщение не должно превышать 10 000 символов"
                });
            }

            const participant = await getParticipant(conversationId, userId);

            if (!participant) {
                return res.status(404).json({
                    message: "Диалог не найден"
                });
            }

            const message = await prisma.$transaction(async (tx) => {
                const created = await tx.message.create({
                    data: {
                        conversationId,
                        senderId: userId,
                        content
                    },
                    include: {
                        sender: {
                            select: {
                                id: true,
                                name: true,
                                role: true
                            }
                        }
                    }
                });

                await tx.conversation.update({
                    where: { id: conversationId },
                    data: { updatedAt: new Date() }
                });

                const otherParticipants = await tx.conversationParticipant.findMany({
                    where: { conversationId, userId: { not: userId } },
                    include: { user: { select: { role: true } } }
                });

                if (otherParticipants.length > 0) {
                    const preview = created.content.length > 90
                        ? created.content.slice(0, 90) + "..."
                        : created.content;
                    await tx.notification.createMany({
                        data: otherParticipants.map(p => ({
                            userId: p.userId,
                            type: "MESSAGE",
                            title: `Сообщение от ${created.sender?.name || "пользователя"}`,
                            body: preview,
                            link: p.user?.role === "TENANT"
                                ? `/pages/tenantMessages.html?conversationId=${conversationId}`
                                : `/pages/messages.html?conversationId=${conversationId}`,
                            conversationId,
                            messageId: created.id
                        })),
                        skipDuplicates: true
                    });
                }

                return created;
            });

            res.status(201).json({
                message: "Сообщение отправлено",
                data: message
            });
        } catch (error) {
            console.error("Ошибка отправки сообщения:", error);
            res.status(500).json({
                message: "Не удалось отправить сообщение"
            });
        }
    });

    router.delete("/messages/:messageId", async (req, res) => {
        try {
            const messageId = Number(req.params.messageId);
            const userId = Number(req.user.userId);
            if (!Number.isInteger(messageId) || messageId <= 0) {
                return res.status(400).json({ message: "Некорректный ID сообщения" });
            }
            const existing = await prisma.message.findUnique({
                where: { id: messageId },
                select: { id: true, senderId: true, deletedAt: true }
            });
            if (!existing) {
                return res.status(404).json({ message: "Сообщение не найдено" });
            }
            if (existing.senderId !== userId) {
                return res.status(403).json({ message: "Вы можете удалять только свои сообщения" });
            }
            if (existing.deletedAt) {
                return res.json({ id: existing.id, deletedAt: existing.deletedAt });
            }
            const updated = await prisma.message.update({
                where: { id: messageId },
                data: { deletedAt: new Date() },
                select: { id: true, deletedAt: true }
            });
            return res.json(updated);
        } catch (error) {
            console.error("Ошибка удаления сообщения:", error);
            return res.status(500).json({ message: "Не удалось удалить сообщение" });
        }
    });

    router.patch("/conversations/:id/read", async (req, res) => {
        try {
            const conversationId = Number(req.params.id);
            const userId = Number(req.user.userId);

            if (!Number.isInteger(conversationId) || conversationId <= 0) {
                return res.status(400).json({
                    message: "Некорректный ID диалога"
                });
            }

            const participant = await getParticipant(conversationId, userId);

            if (!participant) {
                return res.status(404).json({
                    message: "Диалог не найден"
                });
            }

            await prisma.conversationParticipant.update({
                where: {
                    conversationId_userId: {
                        conversationId,
                        userId
                    }
                },
                data: {
                    lastReadAt: new Date()
                }
            });

            await prisma.notification.updateMany({
                where: {
                    userId,
                    conversationId,
                    isRead: false
                },
                data: {
                    isRead: true
                }
            });

            res.json({
                message: "Диалог отмечен прочитанным"
            });
        } catch (error) {
            console.error("Ошибка отметки прочтения:", error);
            res.status(500).json({
                message: "Не удалось отметить диалог прочитанным"
            });
        }
    });

    router.get("/users", async (req, res) => {
        try {
            const userId = Number(req.user.userId);
            const where = {
                id: { not: userId },
                workspace: null,
                companyId: null,
                role: { not: "ADMIN" }
            };

            if (req.user.role === "TENANT") {
                const allowedIds = await getAllowedTenantContactIds(userId);
                if (!allowedIds.length) {
                    return res.json({ users: [] });
                }
                where.id = { in: allowedIds };
            } else if (req.user.role === "OWNER" || req.user.role === "MANAGER") {
                const allowedIds = await getAllowedPortfolioContactIds(req.user);
                if (!allowedIds.length) {
                    return res.json({ users: [] });
                }
                where.id = { in: allowedIds };
            }

            const users = await prisma.user.findMany({
                where,
                orderBy: { name: "asc" },
                select: {
                    id: true,
                    name: true,
                    role: true
                }
            });

            res.json({ users });
        } catch (error) {
            console.error("Ошибка получения пользователей:", error);
            res.status(500).json({
                message: "Не удалось загрузить пользователей"
            });
        }
    });

    return router;
}