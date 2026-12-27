import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AppError } from "./errors.mjs";

/** 每个作品一个 JSON；图片存在本机服务里，这里只记 key。同一作品的写入排队执行。 */
export class Projects {
    constructor({ dir, removeImage }) {
        this.dir = dir;
        this.removeImage = removeImage;
        this.queues = new Map();
    }

    file(id) {
        if (!/^[\w-]+$/.test(id)) {
            throw new AppError("failed", "作品不存在");
        }
        return join(this.dir, `${id}.json`);
    }

    async read(id) {
        const text = await readFile(this.file(id), "utf8").catch(() => null);
        if (!text) {
            throw new AppError("failed", "作品不存在，可能已经被删除");
        }
        return JSON.parse(text);
    }

    async write(project) {
        await mkdir(this.dir, { recursive: true });
        const target = this.file(project.id);
        const temporary = `${target}.${randomUUID()}.tmp`;
        await writeFile(temporary, JSON.stringify(project));
        await rename(temporary, target);
        return project;
    }

    update(id, change) {
        const run = (this.queues.get(id) || Promise.resolve())
            .catch(() => {})
            .then(async () => {
                const project = await this.read(id);
                const result = await change(project);
                project.updatedAt = new Date().toISOString();
                await this.write(project);
                return result ?? project;
            });
        this.queues.set(id, run);
        return run;
    }

    async list() {
        const names = (await readdir(this.dir).catch(() => [])).filter((name) => name.endsWith(".json"));
        const all = await Promise.all(names.map((name) => this.read(name.slice(0, -5)).catch(() => null)));
        return all.filter(Boolean).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }

    create({ name, kind, pages, sourceKey }) {
        const now = new Date().toISOString();
        return this.write({
            id: randomUUID(),
            name,
            kind,
            sourceKey,
            createdAt: now,
            updatedAt: now,
            pages: pages.map(({ key, width, height, ...rest }) => {
                const version = { id: randomUUID(), parentId: null, key, width, height, label: "原图", source: "original", createdAt: now };
                return { id: randomUUID(), width, height, ...rest, versions: [version], candidates: [], currentVersionId: version.id };
            }),
        });
    }

    rename(id, name) {
        return this.update(id, (project) => {
            project.name = String(name).trim() || project.name;
        });
    }

    async duplicate(id) {
        const project = await this.read(id);
        const now = new Date().toISOString();
        const pages = project.pages.map((page) => ({ ...page, id: randomUUID() }));
        return this.write({ ...project, pages, id: randomUUID(), name: `${project.name} 副本`, createdAt: now, updatedAt: now });
    }

    async remove(id) {
        const project = await this.read(id);
        await rm(this.file(id));
        // 副本和原作品共用图片，只删没有别的作品在用的。
        const used = new Set((await this.list()).flatMap(imageKeys));
        const unused = imageKeys(project).filter((key) => !used.has(key));
        const results = await Promise.allSettled(unused.map((key) => this.removeImage(key)));
        const left = results.filter((result) => result.status === "rejected").length;
        if (left) {
            console.error(`删除作品后有 ${left} 张图片没有清掉`);
        }
    }

    /** candidate 为 true 时只放进待挑选，不改当前版本。 */
    addVersions(id, pageId, items, candidate = false) {
        return this.update(id, (project) => {
            const page = findPage(project, pageId);
            const versions = items.map((item) => ({ id: randomUUID(), createdAt: new Date().toISOString(), ...item }));
            if (candidate) {
                // 已付费的图都留着，直到用户挑走或删除作品。
                page.candidates = [...versions, ...page.candidates];
            } else {
                page.versions.push(...versions);
                page.currentVersionId = versions.at(-1).id;
            }
            return versions;
        });
    }

    /** 界面只传 pageId 和 versionId，所以按页查找作品。 */
    async findByPage(pageId) {
        const project = (await this.list()).find((item) => item.pages.some((page) => page.id === pageId));
        if (!project) {
            throw new AppError("failed", "作品不存在，可能已经被删除");
        }
        return project.id;
    }

    async commit(pageId, versionId) {
        return this.update(await this.findByPage(pageId), (project) => {
            const page = findPage(project, pageId);
            const chosen = [...page.candidates, ...page.versions].find((item) => item.id === versionId);
            if (!chosen) {
                throw new AppError("failed", "这张图已经不在待挑选里了");
            }
            // 重试时可能已经放进去了，不重复添加。
            if (!page.versions.includes(chosen)) {
                page.versions.push(chosen);
            }
            page.currentVersionId = chosen.id;
            page.candidates = page.candidates.filter((item) => item !== chosen);
            return chosen;
        });
    }

    async setCurrent(pageId, versionId) {
        return this.update(await this.findByPage(pageId), (project) => {
            const page = findPage(project, pageId);
            if (!page.versions.some((item) => item.id === versionId)) {
                throw new AppError("failed", "这个版本不存在");
            }
            page.currentVersionId = versionId;
        });
    }
}

export function findPage(project, pageId) {
    const page = project.pages.find((item) => item.id === pageId);
    if (!page) {
        throw new AppError("failed", "这一页不存在");
    }
    return page;
}

export function imageKeys(project) {
    const versions = project.pages.flatMap((page) => [...page.versions, ...page.candidates]);
    return [...new Set([...versions.map((version) => version.key), ...project.pages.map((page) => page.thumbKey), project.sourceKey].filter(Boolean))];
}
