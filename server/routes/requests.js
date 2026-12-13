import express from "express";
import { propertyScope, requestScope, writePortfolio } from "../portfolio.js";

export default function createRequestsRouter(prisma, auth, requirePortfolio = (_req, _res, next) => next()) {
    const router = express.Router();

    const statusLabels = {
        NEW: "Новая",
        IN_PROGRESS: "В работе",
        WAITING: "Ожидает",
        COMPLETED: "Выполнена",
        CANCELLED: "Отменена"
    };

    function requestAccessWhere(user) {
        if (user.role === "TENANT") {
            return { tenant: { userId: user.id } };
        }
        return requestScope(user);
    }

    function validatePhotos(photos) {
        if (photos === undefined || photos === null) return { value: undefined };
        if (!Array.isArray(photos)) return { error: "Некорректный формат фотографий" };
        if (photos.length > 4) return { error: "Можно прикрепить не более 4 фотографий" };
        const result = [];
        for (const item of photos) {
            const rawUrl = typeof item === "string" ? item : item?.dataUrl;
            const rawName = typeof item === "object" && item?.name ? String(item.name).slice(0, 120) : "photo.jpg";
            const match = typeof rawUrl === "string"
                ? /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(rawUrl)
                : null;
            if (!match) {
                return { error: "Поддерживаются только изображения (JPEG, PNG, WEBP)" };
            }
            const mimeType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
            const imageData = Buffer.from(match[2], "base64");
            if (!imageData.length) {
                return { error: "Нельзя прикрепить пустой файл" };
            }
            if (imageData.length > 5 * 1024 * 1024) {
                return { error: "Размер каждого фото не должен превышать 5 МБ" };
            }
            result.push({
                fileName: rawName,
                mimeType,
                fileSize: imageData.length,
                imageData
            });
        }
        return { value: result };
    }

    const statuses = [
        "NEW",
        "IN_PROGRESS",
        "WAITING",
        "COMPLETED",
        "CANCELLED"
    ];

    const priorities = [
        "LOW",
        "NORMAL",
        "HIGH",
        "URGENT"
    ];

    const types = [
        "REPAIR",
        "PLUMBING",
        "ELECTRICITY",
        "HEATING",
        "CLEANING",
        "OTHER"
    ];

    function findAssignee(db, id, property) {
        return db.user.findFirst({
            where: {
                id,
                workspace: null,
                blockedAt: null,
                OR: [{ id: property.managerId ?? 0, role: "MANAGER" }, { id: property.ownerId, role: "OWNER" }]
            },
            select: { id: true }
        });
    }

    function tenantForProperty(db, id, property) {
        return db.tenant.findFirst({ where: {
            id, ownerId: property.ownerId,
            OR: [{ properties: { some: { id: property.id } } }, { contracts: { some: { propertyId: property.id } } }]
        }, select: { id: true } });
    }

    function parseId(value) {
        const id = Number(value);
        return Number.isInteger(id) && id > 0 ? id : null;
    }

    function validateRequestBody(body, partial = false) {
        const errors = [];

        if (!partial || body.title !== undefined) {
            if (
                typeof body.title !== "string" ||
                body.title.trim().length < 3 ||
                body.title.trim().length > 200
            ) {
                errors.push("Название должно содержать от 3 до 200 символов");
            }
        }

        if (!partial || body.description !== undefined) {
            if (
                typeof body.description !== "string" ||
                body.description.trim().length < 3 ||
                body.description.trim().length > 10000
            ) {
                errors.push("Описание должно содержать от 3 до 10000 символов");
            }
        }

        if (
            body.type !== undefined &&
            !types.includes(body.type)
        ) {
            errors.push("Некорректный тип заявки");
        }

        if (
            body.status !== undefined &&
            !statuses.includes(body.status)
        ) {
            errors.push("Некорректный статус заявки");
        }

        if (
            body.priority !== undefined &&
            !priorities.includes(body.priority)
        ) {
            errors.push("Некорректный приоритет заявки");
        }

        if (
            body.tenantId !== undefined &&
            body.tenantId !== null &&
            !parseId(body.tenantId)
        ) {
            errors.push("Некорректный ID арендатора");
        }

        if (
            body.assignedToId !== undefined &&
            body.assignedToId !== null &&
            !parseId(body.assignedToId)
        ) {
            errors.push("Некорректный ID ответственного");
        }

        return errors;
    }

    const includeRequest = {
        property: {
            select: {
                id: true,
                name: true,
                address: true,
                ownerId: true
            }
        },
        tenant: {
            select: {
                id: true,
                fullName: true,
                email: true,
                phone: true
            }
        },
        assignedTo: {
            select: {
                id: true,
                name: true,
                email: true,
                role: true
            }
        },
        attachments: {
            select: {
                id: true,
                fileName: true,
                mimeType: true,
                fileSize: true,
                createdAt: true
            },
            orderBy: { id: "asc" }
        },
        comments: {
            orderBy: { createdAt: "asc" },
            include: {
                author: {
                    select: {
                        id: true,
                        name: true,
                        role: true
                    }
                }
            }
        }
    };

    router.get("/", async (req, res) => {
        try {

            const { status, priority, type, search } = req.query;

            const where = requestAccessWhere(req.user);

            if (status && status !== "ALL") {
                if (!statuses.includes(status)) {
                    return res.status(400).json({
                        message: "Некорректный фильтр статуса"
                    });
                }

                where.status = status;
            }

            if (priority && priority !== "ALL") {
                if (!priorities.includes(priority)) {
                    return res.status(400).json({
                        message: "Некорректный фильтр приоритета"
                    });
                }

                where.priority = priority;
            }

            if (type && type !== "ALL") {
                if (!types.includes(type)) {
                    return res.status(400).json({
                        message: "Некорректный фильтр типа"
                    });
                }

                where.type = type;
            }

            if (typeof search === "string" && search.trim()) {
                const query = search.trim();

                where.OR = [
                    {
                        title: {
                            contains: query,
                            mode: "insensitive"
                        }
                    },
                    {
                        description: {
                            contains: query,
                            mode: "insensitive"
                        }
                    },
                    {
                        property: {
                            name: {
                                contains: query,
                                mode: "insensitive"
                            }
                        }
                    },
                    {
                        tenant: {
                            fullName: {
                                contains: query,
                                mode: "insensitive"
                            }
                        }
                    }
                ];
            }

            const [requests, total, grouped] = await Promise.all([
                prisma.request.findMany({
                    where,
                    include: includeRequest,
                    orderBy: [
                        { createdAt: "desc" },
                        { id: "desc" }
                    ]
                }),

                prisma.request.count({ where }),

                prisma.request.groupBy({
                    by: ["status"],
                    where: requestAccessWhere(req.user),
                    _count: { _all: true }
                })
            ]);

            const summary = {
                total,
                new: 0,
                inProgress: 0,
                waiting: 0,
                completed: 0,
                cancelled: 0
            };

            for (const group of grouped) {
                const count = group._count._all;

                if (group.status === "NEW") summary.new = count;
                if (group.status === "IN_PROGRESS") summary.inProgress = count;
                if (group.status === "WAITING") summary.waiting = count;
                if (group.status === "COMPLETED") summary.completed = count;
                if (group.status === "CANCELLED") summary.cancelled = count;
            }

            return res.json({
                requests,
                summary
            });
        } catch (error) {
            console.error("Ошибка получения заявок:", error);

            return res.status(500).json({
                message: "Не удалось загрузить заявки"
            });
        }
    });

    router.get("/attachments/:attachmentId", async (req, res) => {
        try {
            const attachmentId = parseId(req.params.attachmentId);
            if (!attachmentId) {
                return res.status(400).json({ message: "Некорректный ID вложения" });
            }
            const attachment = await prisma.requestAttachment.findFirst({
                where: {
                    id: attachmentId,
                    request: requestAccessWhere(req.user)
                },
                select: {
                    fileName: true,
                    mimeType: true,
                    fileSize: true,
                    imageData: true
                }
            });
            if (!attachment) {
                return res.status(404).json({ message: "Вложение не найдено" });
            }
            res.setHeader("Content-Type", attachment.mimeType);
            res.setHeader("Content-Length", String(attachment.fileSize));
            res.setHeader("Cache-Control", "private, max-age=86400");
            return res.send(Buffer.from(attachment.imageData));
        } catch (error) {
            console.error("Ошибка получения вложения:", error);
            return res.status(500).json({ message: "Не удалось загрузить фотографию" });
        }
    });

    router.get("/:id", async (req, res) => {
        try {
            const id = parseId(req.params.id);

            if (!id) {
                return res.status(400).json({
                    message: "Некорректный ID заявки"
                });
            }

            const request = await prisma.request.findFirst({
                where: { id, ...requestAccessWhere(req.user) },
                include: includeRequest
            });

            if (!request) {
                return res.status(404).json({
                    message: "Заявка не найдена"
                });
            }

            return res.json(request);
        } catch (error) {
            console.error("Ошибка получения заявки:", error);

            return res.status(500).json({
                message: "Не удалось загрузить заявку"
            });
        }
    });

    router.post("/", async (req, res, next) => {
        if (req.user.role === "TENANT") {
            try {
                const errors = validateRequestBody({
                    title: req.body?.title,
                    description: req.body?.description,
                    type: req.body?.type,
                    priority: req.body?.priority
                });
                const photoCheck = validatePhotos(req.body?.photos);
                if (photoCheck.error) errors.push(photoCheck.error);
                if (errors.length) {
                    return res.status(400).json({ message: errors.join(". ") });
                }

                const requestedPropertyId = parseId(req.body?.propertyId);
                const contractWhere = {
                    status: "ACTIVE",
                    tenant: {
                        OR: [
                            { userId: req.user.id },
                            ...(req.user.email ? [{ email: req.user.email }] : [])
                        ]
                    },
                    ...(requestedPropertyId ? { propertyId: requestedPropertyId } : {})
                };
                const activeContract = await prisma.contract.findFirst({
                    where: contractWhere,
                    orderBy: { id: "desc" },
                    select: {
                        id: true,
                        ownerId: true,
                        propertyId: true,
                        tenantId: true
                    }
                });

                if (!activeContract) {
                    return res.status(403).json({
                        message: "Создавать заявки можно только по объекту с действующим договором аренды"
                    });
                }

                const request = await prisma.request.create({
                    data: {
                        title: req.body.title.trim(),
                        description: req.body.description.trim(),
                        type: req.body.type || "REPAIR",
                        priority: req.body.priority || "NORMAL",
                        status: "NEW",
                        ownerId: activeContract.ownerId,
                        propertyId: activeContract.propertyId,
                        tenantId: activeContract.tenantId,
                        attachments: photoCheck.value && photoCheck.value.length
                            ? { create: photoCheck.value }
                            : undefined,
                        comments: {
                            create: {
                                authorId: req.user.id,
                                kind: "STATUS",
                                body: "Заявка создана арендатором"
                            }
                        }
                    },
                    include: includeRequest
                });

                await prisma.notification.create({
                    data: {
                        userId: activeContract.ownerId,
                        type: "REQUEST",
                        title: "Новая заявка от арендатора",
                        body: request.title,
                        link: "/pages/requests.html"
                    }
                }).catch(() => {});

                return res.status(201).json({
                    message: "Заявка создана",
                    request
                });
            } catch (error) {
                console.error("Ошибка создания заявки арендатором:", error);
                return res.status(500).json({
                    message: "Не удалось создать заявку"
                });
            }
        }
        return requirePortfolio(req, res, next);
    }, writePortfolio(prisma, auth, async (req, res, db) => {
        try {

            const errors = validateRequestBody(req.body);

            if (errors.length) {
                return res.status(400).json({
                    message: errors.join(". ")
                });
            }

            const propertyId = parseId(req.body.propertyId);

            if (!propertyId) {
                return res.status(400).json({
                    message: "Выберите объект недвижимости"
                });
            }

            const property = await db.property.findFirst({
                where: {
                    id: propertyId,
                    ...propertyScope(req.user)
                },
                select: {
                    id: true,
                    tenantId: true,
                    ownerId: true,
                    managerId: true
                }
            });

            if (!property) {
                return res.status(404).json({
                    message: "Объект не найден"
                });
            }

            let tenantId = null;

            if (req.body.tenantId !== undefined && req.body.tenantId !== null) {
                tenantId = parseId(req.body.tenantId);

                const tenant = tenantId && await tenantForProperty(db, tenantId, property);

                if (!tenant) {
                    return res.status(400).json({
                        message: "Арендатор не найден"
                    });
                }
            } else {
                tenantId = property.tenantId;
            }

            let assignedToId = null;

            if (
                req.body.assignedToId !== undefined &&
                req.body.assignedToId !== null
            ) {
                assignedToId = parseId(req.body.assignedToId);

                const assignee = assignedToId ? await findAssignee(db, assignedToId, property) : null;

                if (!assignee) {
                    return res.status(400).json({
                        message: "Ответственный пользователь не найден"
                    });
                }
            }

            const request = await db.request.create({
                data: {
                    title: req.body.title.trim(),
                    description: req.body.description.trim(),
                    type: req.body.type || "OTHER",
                    status: "NEW",
                    priority: req.body.priority || "NORMAL",
                    ownerId: property.ownerId,
                    propertyId,
                    tenantId,
                    assignedToId
                },
                include: includeRequest
            });

            return res.status(201).json({
                message: "Заявка создана",
                request
            });
        } catch (error) {
            console.error("Ошибка создания заявки:", error);

            return res.status(500).json({
                message: "Не удалось создать заявку"
            });
        }
    }));

    router.post("/:id/comments", async (req, res) => {
        try {
            const id = parseId(req.params.id);
            if (!id) {
                return res.status(400).json({ message: "Некорректный ID заявки" });
            }
            const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
            if (!body || body.length > 2000) {
                return res.status(400).json({ message: "Комментарий должен содержать от 1 до 2000 символов" });
            }
            const existing = await prisma.request.findFirst({
                where: { id, ...requestAccessWhere(req.user) },
                select: { id: true }
            });
            if (!existing) {
                return res.status(404).json({ message: "Заявка не найдена" });
            }
            const comment = await prisma.requestComment.create({
                data: {
                    requestId: id,
                    authorId: req.user.id,
                    kind: "COMMENT",
                    body
                },
                include: {
                    author: {
                        select: { id: true, name: true, role: true }
                    }
                }
            });
            return res.status(201).json({ comment });
        } catch (error) {
            console.error("Ошибка добавления комментария:", error);
            return res.status(500).json({ message: "Не удалось добавить комментарий" });
        }
    });

    router.put("/:id", requirePortfolio, writePortfolio(prisma, auth, async (req, res, db) => {
        try {
            const id = parseId(req.params.id);

            if (!id) {
                return res.status(400).json({
                    message: "Некорректный ID заявки"
                });
            }

            const existing = await db.request.findFirst({
                where: { id, ...requestScope(req.user) }, include: { property: true }
            });

            if (!existing) {
                return res.status(404).json({
                    message: "Заявка не найдена"
                });
            }

            const errors = validateRequestBody(req.body, true);

            if (errors.length) {
                return res.status(400).json({
                    message: errors.join(". ")
                });
            }

            const data = {};
            let property = existing.property;

            if (req.body.title !== undefined) {
                data.title = req.body.title.trim();
            }

            if (req.body.description !== undefined) {
                data.description = req.body.description.trim();
            }

            if (req.body.type !== undefined) {
                data.type = req.body.type;
            }

            if (req.body.priority !== undefined) {
                data.priority = req.body.priority;
            }

            if (req.body.status !== undefined) {
                data.status = req.body.status;

                data.completedAt = req.body.status === "COMPLETED"
                    ? new Date()
                    : null;
            }

            if (req.body.propertyId !== undefined) {
                const propertyId = parseId(req.body.propertyId);

                if (!propertyId) {
                    return res.status(400).json({
                        message: "Некорректный объект"
                    });
                }

                property = await db.property.findFirst({
                    where: {
                        id: propertyId,
                        ownerId: existing.ownerId,
                        ...propertyScope(req.user)
                    },
                    select: {
                        id: true,
                        tenantId: true,
                        ownerId: true,
                        managerId: true
                    }
                });

                if (!property) {
                    return res.status(400).json({
                        message: "Объект не найден"
                    });
                }

                data.propertyId = propertyId;

                if (req.body.tenantId === undefined) {
                    data.tenantId = property.tenantId;
                }
            }

            if (req.body.tenantId !== undefined) {
                if (req.body.tenantId === null) {
                    data.tenantId = null;
                } else {
                    const tenantId = parseId(req.body.tenantId);

                    const tenant = tenantId && await tenantForProperty(db, tenantId, property);

                    if (!tenant) {
                        return res.status(400).json({
                            message: "Арендатор не найден"
                        });
                    }

                    data.tenantId = tenantId;
                }
            }

            if (req.body.assignedToId !== undefined) {
                if (req.body.assignedToId === null) {
                    data.assignedToId = null;
                } else {
                    const assignedToId = parseId(req.body.assignedToId);

                    const assignee = assignedToId ? await findAssignee(db, assignedToId, property) : null;

                    if (!assignee) {
                        return res.status(400).json({
                            message: "Ответственный пользователь не найден"
                        });
                    }

                    data.assignedToId = assignedToId;
                }
            }

            if (data.propertyId && req.body.assignedToId === undefined && existing.assignedToId
                && !await findAssignee(db, existing.assignedToId, property)) data.assignedToId = null;

            if (data.status && data.status !== existing.status) {
                data.comments = {
                    create: {
                        authorId: req.user.id,
                        kind: "STATUS",
                        body: `Статус изменён: ${statusLabels[existing.status] || existing.status} → ${statusLabels[data.status] || data.status}`
                    }
                };
            }

            const request = await db.request.update({
                where: { id },
                data,
                include: includeRequest
            });

            return res.json({
                message: "Заявка обновлена",
                request
            });
        } catch (error) {
            console.error("Ошибка обновления заявки:", error);

            return res.status(500).json({
                message: "Не удалось обновить заявку"
            });
        }
    }));

    router.delete("/:id", requirePortfolio, writePortfolio(prisma, auth, async (req, res, db) => {
        try {
            const id = parseId(req.params.id);

            if (!id) {
                return res.status(400).json({
                    message: "Некорректный ID заявки"
                });
            }

            const existing = await db.request.findFirst({
                where: { id, ...requestScope(req.user) },
                select: { id: true }
            });

            if (!existing) {
                return res.status(404).json({
                    message: "Заявка не найдена"
                });
            }

            await db.request.delete({
                where: { id }
            });

            return res.json({
                message: "Заявка удалена"
            });
        } catch (error) {
            console.error("Ошибка удаления заявки:", error);

            return res.status(500).json({
                message: "Не удалось удалить заявку"
            });
        }
    }));

    return router;
}