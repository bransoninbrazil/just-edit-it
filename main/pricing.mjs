import { MAX_PIXELS, MIN_PIXELS, supportsTransparent } from "./generate.mjs";

const NOTES = {
    "doubao-seedream-5.5": "推荐，支持透明底",
    "doubao-seedream-5.0-flash": "最便宜，适合快速试",
    "doubao-seedream-5.0-pro": "细节更好，较贵",
};
const REFRESH = 5 * 60 * 1000;
const BLOCKED = 30 * 60 * 1000;

/** 模型和价格都来自中转站公开的 /api/prices，价格已经是用户要付的积分。 */
export class Pricing {
    constructor(server, models) {
        this.server = server;
        this.models = models;
        this.rows = [];
        this.loadedAt = 0;
        this.blocked = new Map();
    }

    /** 上游说没开通的模型先藏起来，过半小时再放出来。 */
    block(id) {
        this.blocked.set(id, Date.now());
    }

    async load() {
        if (Date.now() - this.loadedAt > REFRESH) {
            const data = await fetch(`${this.server}/api/prices`, { signal: AbortSignal.timeout(15000) }).then((response) => response.json()).catch((error) => {
                if (!this.rows.length) {
                    throw error;
                }
            });
            if (data) {
                this.rows = Array.isArray(data) ? data : Object.values(data).find(Array.isArray) || [];
                this.loadedAt = Date.now();
            }
        }
        return this.rows;
    }

    perImage(row, width, height) {
        const pixels = width && height ? Math.max(MIN_PIXELS, Math.min(MAX_PIXELS, width * height)) : MAX_PIXELS;
        const tier = row.output_tiers?.find((item) => pixels <= item.max_pixels);
        return tier ? tier.output : row.output;
    }

    async list() {
        // 离线时拿不到列表，仍然全部列出，让手动工具照常可用。
        const rows = await this.load().catch(() => null);
        const open = (id) => !(Date.now() - this.blocked.get(id) < BLOCKED);
        return this.models.filter((id) => open(id) && (!rows || rows.some((item) => item.model === id))).map((id) => {
            const row = rows?.find((item) => item.model === id);
            return {
                id,
                name: row?.name || id,
                note: NOTES[id] || "",
                creditsPerImage: row ? this.perImage(row) : null,
                supportsTransparent: supportsTransparent(id),
            };
        });
    }

    async estimate({ model, count = 1, width, height, references = 1 }) {
        const row = (await this.load()).find((item) => item.model === model);
        if (!row) {
            return { credits: null };
        }
        // 5.0 Pro 的第一张参考图免费。
        const paid = model.includes("5.0-pro") ? Math.max(0, references - 1) : references;
        const credits = count * (this.perImage(row, width, height) + paid * row.input_miss);
        return { credits: Math.round(credits * 100) / 100 };
    }
}
