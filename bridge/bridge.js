// 真实接口：界面在软件里通过这个文件调用本机功能。
import { applyOperations, inkBox, LABELS, limitSize, loadCanvas, makeCanvas, measureLine, mergeRegion, prepareRegion, textColor, toBlob } from "/bridge/engine.js";

class BridgeError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

async function invoke(name, input) {
    const { value, error } = await window.jei.invoke(name, input);
    if (error) {
        throw new BridgeError(error.code, error.message);
    }
    return value;
}

/** 引擎和 PDF 抛出的普通错误也统一成 {code, message}。 */
const guard = (action) => async (...args) => {
    try {
        return await action(...args);
    } catch (error) {
        throw error.code && typeof error.code === "string" ? error : new BridgeError("failed", error.message || "操作失败");
    }
};

const checkCancelled = (signal) => {
    if (signal?.aborted) {
        throw new BridgeError("cancelled", "已取消");
    }
};

const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

async function storeCanvas(canvas, type = "image/png", quality) {
    const blob = await toBlob(canvas, type, quality);
    const key = await invoke("putImage", { bytes: await bytesOf(blob), type: blob.type });
    return { key, width: canvas.width, height: canvas.height };
}

// ---------- 账号 ----------

export const account = () => invoke("account");
export const cancelLogin = () => invoke("cancelLogin");
/** 授权页被关掉后重新打开。 */
export const reopenLogin = () => invoke("reopenLogin");
export const logout = () => invoke("logout");
export const openTopup = () => invoke("openTopup");

export async function login({ onPending } = {}) {
    const off = window.jei.on("login-pending", (pending) => onPending?.(pending));
    try {
        return await invoke("login");
    } finally {
        off();
    }
}

/** CREADUCK-API 换账号时触发；返回取消监听的函数。 */
export const onAccountChange = (listener) => window.jei.on("account-changed", listener);

// ---------- 作品 ----------

export const projects = () => invoke("projects");
export const project = (id) => invoke("project", id);
export const renameProject = (id, name) => invoke("renameProject", { id, name });
export const duplicateProject = (id) => invoke("duplicateProject", id);
export const deleteProject = (id) => invoke("deleteProject", id);
export const setCurrentVersion = (pageId, versionId) => invoke("setCurrentVersion", { pageId, versionId });
export const commitCandidate = (pageId, versionId) => invoke("commitCandidate", { pageId, versionId });

export const openFile = guard(async (file) => {
    const picked = file ? { name: file.name, bytes: await bytesOf(file) } : await invoke("pickFile");
    const name = picked.name.replace(/\.[^.]+$/, "");
    const bytes = new Uint8Array(picked.bytes);
    if (String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-") {
        const { renderPdf } = await import("/bridge/pdf.js");
        const pages = [];
        await renderPdf(bytes, async (canvas, info) => {
            const original = await storeCanvas(canvas, "image/jpeg", 0.95);
            const thumb = await storeCanvas(limitSize(canvas, 480), "image/jpeg", 0.8);
            pages.push({ ...original, ...info, thumbKey: thumb.key });
        });
        // 系统第一次识别文字要十几秒，打开 PDF 时先在后台预热。
        void toBlob(makeCanvas(64, 64)).then(bytesOf).then((blank) => invoke("recognize", blank)).catch(() => {});
        const sourceKey = await invoke("putImage", { bytes, type: "application/pdf" });
        return invoke("createProject", { name, kind: "pdf", pages, sourceKey });
    }
    let canvas;
    try {
        canvas = await loadCanvas(new Blob([bytes]));
    } catch {
        const converted = await invoke("convertImage", { name: picked.name, bytes });
        canvas = await loadCanvas(new Blob([converted]));
    }
    const original = await storeCanvas(canvas);
    const thumb = await storeCanvas(limitSize(canvas, 480), "image/webp", 0.8);
    return invoke("createProject", { name, kind: "image", pages: [{ ...original, thumbKey: thumb.key }] });
});

async function findVersion(projectId, pageId, versionId) {
    const current = await project(projectId);
    const page = current.pages.find((item) => item.id === pageId);
    const version = page && [...page.versions, ...page.candidates].find((item) => item.id === (versionId || page.currentVersionId));
    if (!version) {
        throw new BridgeError("failed", "这个版本不存在");
    }
    return { page, version };
}

// ---------- AI 改图 ----------

export const models = () => invoke("models");
/** 局部改图会多传一张标记图；附的参考图也按张计费。 */
export const estimate = ({ action, model, count = 1, width, height, region, referenceCount = 0 }) =>
    invoke("estimate", { model, count, width, height, references: (region && action !== "cutout" ? 2 : 1) + referenceCount });

const KEEP = "其他内容、构图、透视和画质保持不变。";
const PROMPTS = {
    edit: (prompt) => `${prompt}\n${KEEP}`,
    cutout: (prompt) => `抠图：只保留主体，去掉背景，背景完全透明。主体的形状、颜色、文字和细节保持不变。${prompt}`,
    replace_text: (prompt) => `把图中指定位置的文字改成：“${prompt}”。沿用原来的字体风格、材质、颜色、立体感、光影和透视，每个字都要准确清楚。${KEEP}`,
    inpaint: (prompt) => `去掉指定位置的杂物，按周围的材质和纹理自然补全背景，不要留下痕迹。${prompt}\n${KEEP}`,
    relight: (prompt) => `只重新打光：${prompt}\n物体、文字和构图保持不变。`,
};
// 界面靠“智能抠图”这个名字判断能不能修边，不要改。
const AI_LABELS = { edit: "对话改图", cutout: "智能抠图", replace_text: "AI 改字", inpaint: "修补", relight: "AI 重打光" };
const GUIDE = "第一张是要修改的图，第二张用蓝色标出了修改范围，只改蓝色范围，输出里不要出现蓝色。";

// 已经付费、但还没存成候选版本的结果。保存失败后点重试，直接接着保存，不再生成。
const unsaved = new Map();

export const aiEdit = guard(async ({ projectId, pageId, versionId, action = "edit", prompt = "", region, referenceFiles = [], model, count = 1, onProgress, signal }) => {
    if (["edit", "replace_text", "relight"].includes(action) && !prompt.trim()) {
        throw new BridgeError("failed", "请先写清楚要怎么改");
    }
    const request = JSON.stringify([projectId, pageId, versionId, action, prompt, region, model, count, referenceFiles.map((file) => [file.name, file.size, file.lastModified])]);
    const { version } = await findVersion(projectId, pageId, versionId);
    onProgress?.(3);
    const source = await loadCanvas(version.imageUrl);
    const local = region && action !== "cutout" ? await prepareRegion(source, region) : null;
    const main = local ? local.input : limitSize(source);
    let results = unsaved.get(request);
    if (!results) {
        const inputs = local ? [main, local.guide] : [main];
        for (const file of referenceFiles) {
            inputs.push(limitSize(await loadCanvas(file), 2048));
        }
        const images = [];
        for (const [index, canvas] of inputs.entries()) {
            // 主图用无损格式，参考图压缩以减少上传时间。
            const stored = index === 0 ? await storeCanvas(canvas) : await storeCanvas(canvas, "image/webp", 0.92);
            images.push(stored.key);
        }
        onProgress?.(10);
        checkCancelled(signal);
        results = await generate({
            model,
            count,
            images,
            width: main.width,
            height: main.height,
            transparent: action === "cutout",
            prompt: (local ? GUIDE : "") + (referenceFiles.length ? `最后 ${referenceFiles.length} 张是参考图。` : "") + PROMPTS[action](prompt.trim()),
            onProgress,
            signal,
        });
        unsaved.set(request, results);
    }
    onProgress?.(92);
    const items = [];
    for (const result of results) {
        const output = await loadCanvas(result.imageUrl);
        const stored = local
            ? await storeCanvas(mergeRegion(source, local, output))
            : { key: result.key, width: output.width, height: output.height };
        const label = action === "edit" ? prompt.trim().slice(0, 24) : AI_LABELS[action];
        items.push({ ...stored, parentId: version.id, label, source: "ai", action });
    }
    const candidates = await invoke("addVersions", { projectId, pageId, items, candidate: true });
    unsaved.delete(request);
    onProgress?.(100);
    const references = (local ? 2 : 1) + referenceFiles.length;
    // 图已经保存好，价格查不到也不能算失败。
    const { credits } = await invoke("estimate", { model, count: results.length, width: main.width, height: main.height, references }).catch(() => ({ credits: null }));
    return { candidates, creditsSpent: credits };
});

async function generate({ onProgress, signal, ...input }) {
    const jobId = crypto.randomUUID();
    const cancel = () => invoke("cancelJob", jobId);
    signal?.addEventListener("abort", cancel, { once: true });
    // 中转站不返回进度，按常见耗时估算，最多走到 90%。
    const started = Date.now();
    const timer = setInterval(() => onProgress?.(Math.round(90 - 80 * Math.exp((started - Date.now()) / 20000))), 500);
    try {
        return await invoke("generate", { jobId, ...input });
    } finally {
        clearInterval(timer);
        signal?.removeEventListener("abort", cancel);
    }
}

// ---------- 手动修改 ----------

export const applyEdits = guard(async ({ projectId, pageId, versionId, operations }) => {
    const { page, version } = await findVersion(projectId, pageId, versionId);
    const source = await loadCanvas(version.imageUrl);
    let reference = source;
    if (operations.some((operation) => operation.type === "restore")) {
        // 补回边缘：往前找到抠图之前的那个版本。
        let cutout = version;
        while (cutout && cutout.action !== "cutout") {
            cutout = page.versions.find((item) => item.id === cutout.parentId);
        }
        const before = page.versions.find((item) => item.id === cutout?.parentId) || page.versions[0];
        reference = await loadCanvas(before.imageUrl);
    }
    const stored = await storeCanvas(await applyOperations(source, operations, reference));
    // 排字会先盖掉原字，对用户来说是一步。
    const named = operations.filter((operation) => operation.type !== "cover" || operations.length === 1);
    const label = [...new Set(named.map((operation) => (operation.mode === "mosaic" ? "马赛克" : LABELS[operation.type])))].join("、");
    const [saved] = await invoke("addVersions", {
        projectId,
        pageId,
        items: [{ ...stored, parentId: version.id, label, source: "manual" }],
    });
    return saved;
});

/** 光效和调整的实时预览：用缩小的图算，不保存。返回画布。 */
let small = {};
export const preview = guard(async (version, operations) => {
    if (small.id !== version.id) {
        small = { id: version.id, canvas: limitSize(await loadCanvas(version.imageUrl), 1200) };
    }
    const scale = small.canvas.width / version.width;
    const scaled = operations.map((operation) =>
        operation.type === "light" ? { ...operation, x: operation.x * scale, y: operation.y * scale, radius: operation.radius * scale } : operation,
    );
    return applyOperations(small.canvas, scaled);
});

// ---------- 扫描件 ----------

export const recognizeText = guard(async ({ projectId, pageId, region }) => {
    const { version } = await findVersion(projectId, pageId);
    const source = await loadCanvas(version.imageUrl);
    const area = region || { x: 0, y: 0, width: source.width, height: source.height };
    const canvas = makeCanvas(area.width, area.height);
    canvas.getContext("2d").drawImage(source, -area.x, -area.y);
    const lines = await invoke("recognize", await bytesOf(await toBlob(canvas)));
    return lines.map((line) => {
        const box = { x: line.x + area.x, y: line.y + area.y, width: line.width, height: line.height };
        // 小于 1 度当作水平；斜的行按识别框算大小。
        const rotation = Math.abs(line.rotation) < 1 ? 0 : line.rotation;
        const ink = (!rotation && inkBox(source, box)) || box;
        const pad = Math.max(2, Math.round(ink.height * 0.08));
        const padded = { x: ink.x - pad, y: ink.y - pad, width: ink.width + pad * 2, height: ink.height + pad * 2 };
        return { ...padded, text: line.text, rotation, color: textColor(source, box), ...measureLine(line.text, ink), ink: { width: ink.width, height: ink.height } };
    });
});

/** 换字体或字重后，按原字的实际大小重新算字号和字间距。 */
export const matchText = (text, ink, { font, weight }) => measureLine(text, ink, { font, weight });

// ---------- 导出 ----------

const TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", pdf: "application/pdf" };

export const exportProject = guard(async ({ projectId, format, quality = 90, scale = 1, pageIds, keepTransparent = true, onProgress, signal }) => {
    const current = await project(projectId);
    const pages = current.pages.filter((page) => !pageIds || pageIds.includes(page.id));
    if (!TYPES[format] || !pages.length) {
        throw new BridgeError("failed", "请选择导出格式和页面");
    }
    if (format !== "pdf" && pages.length > 1) {
        throw new BridgeError("failed", "多页请导出为 PDF，或一次选一页导出图片");
    }
    const path = await invoke("pickSavePath", { name: current.name, extension: format });
    const currentCanvas = (page) => loadCanvas(page.versions.find((version) => version.id === page.currentVersionId).imageUrl);
    let bytes;
    if (format === "pdf") {
        const { buildPdf } = await import("/bridge/pdf.js");
        const sourceBytes = current.sourceUrl && new Uint8Array(await (await fetch(current.sourceUrl)).arrayBuffer());
        bytes = await buildPdf(
            pages.map((page) => ({ ...page, edited: page.currentVersionId !== page.versions[0].id, canvas: () => currentCanvas(page) })),
            {
                sourceBytes,
                quality,
                scale,
                onPage: (done, total) => {
                    checkCancelled(signal);
                    onProgress?.({ done, total });
                },
            },
        );
    } else {
        let canvas = await currentCanvas(pages[0]);
        if (scale !== 1) {
            const sized = makeCanvas(canvas.width * scale, canvas.height * scale);
            const ctx = sized.getContext("2d");
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(canvas, 0, 0, sized.width, sized.height);
            canvas = sized;
        }
        if (format === "jpg" || !keepTransparent) {
            const flat = makeCanvas(canvas.width, canvas.height);
            const ctx = flat.getContext("2d");
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, flat.width, flat.height);
            ctx.drawImage(canvas, 0, 0);
            canvas = flat;
        }
        bytes = await bytesOf(await toBlob(canvas, TYPES[format], quality / 100));
        onProgress?.({ done: 1, total: 1 });
    }
    checkCancelled(signal);
    return invoke("writeExport", { path, bytes });
});
export const revealInFinder = (path) => invoke("revealInFinder", path);

// ---------- 设置 ----------

export const settings = () => invoke("settings");
export const saveSettings = (patch) => invoke("saveSettings", patch);
export const chooseFolder = () => invoke("chooseFolder");
export const checkUpdate = () => invoke("checkUpdate");
export const about = () => invoke("about");
export const licenses = () => invoke("licenses");
export const openBrowserLicenses = () => invoke("openBrowserLicenses");
export const fonts = () => invoke("fonts");
