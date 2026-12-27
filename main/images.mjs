import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AppError } from "./errors.mjs";

const EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "application/pdf": "pdf" };
const TYPES = Object.fromEntries(Object.entries(EXTENSIONS).map(([type, extension]) => [extension, type]));

/** 作品里的图片和 PDF 原件，存在用户选的作品文件夹。key 就是文件名。 */
export class Images {
    constructor(dir) {
        this.dir = dir;
    }

    file(key) {
        if (!/^[\w-]+\.(png|jpg|webp|pdf)$/.test(key)) {
            throw new AppError("failed", "图片不存在");
        }
        return join(this.dir, key);
    }

    async put(bytes, type) {
        const extension = EXTENSIONS[type];
        if (!extension) {
            throw new AppError("unsupported_file", "不支持这种图片格式");
        }
        const key = `${randomUUID()}.${extension}`;
        await mkdir(this.dir, { recursive: true });
        await writeFile(this.file(key), bytes).catch((error) => {
            throw new AppError("failed", error.code === "ENOSPC" ? "磁盘空间不够，图片没有保存" : `图片没有保存成功：${error.message}`);
        });
        return key;
    }

    async read(key) {
        const bytes = await readFile(this.file(key)).catch(() => {
            throw new AppError("failed", "图片文件不见了，可能被移动或删除");
        });
        return { bytes, type: TYPES[key.split(".").pop()] };
    }

    delete(key) {
        return rm(this.file(key), { force: true });
    }
}
