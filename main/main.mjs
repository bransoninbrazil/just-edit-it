import electron, { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, protocol, session, shell } from "electron";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { Account } from "./account.mjs";
import { AppError, toAppError } from "./errors.mjs";
import { generate, IMAGE_MODELS } from "./generate.mjs";
import { Images } from "./images.mjs";
import { Pricing } from "./pricing.mjs";
import { Projects } from "./projects.mjs";

const require = createRequire(import.meta.url);
const adslot = require("../lib/cdk/adslot-main.js");
const charter = require("../lib/cdk/charter.js");
const induction = require("../lib/cdk/induction.js");
const { clearBalanceAlert, showBalanceAlert } = require("../lib/cdk/creaduck-balance-alert.js");

const run = promisify(execFile);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const server = process.env.JEI_SERVER || "https://api.creaduck.com";
if (process.env.JEI_USER_DATA) {
    app.setPath("userData", process.env.JEI_USER_DATA);
}
const userData = app.getPath("userData");
const settingsFile = join(userData, "settings.json");
const helper = join(app.isPackaged ? process.resourcesPath : join(root, "helper"), "jei-helper");

protocol.registerSchemesAsPrivileged([
    { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let window;
let images;
let projects;
let account;
let ready = false;
const pricing = new Pricing(server, IMAGE_MODELS);
const running = new Map();
let settings;

const defaults = {
    model: IMAGE_MODELS[0],
    count: 1,
    folder: join(app.getPath("documents"), "Just Edit It"),
    theme: "system",
};

async function saveSettings(patch) {
    settings = { ...settings, ...patch };
    nativeTheme.themeSource = settings.theme;
    await mkdir(userData, { recursive: true });
    await writeFile(settingsFile, JSON.stringify(settings, null, 2));
    return settings;
}

const send = (channel, payload) => window?.webContents.send(channel, payload);
const url = (key) => `app://jei/image/${encodeURIComponent(key)}`;
// 界面的时间一律用毫秒。
const versionView = ({ key, createdAt, ...version }) => ({ ...version, createdAt: Date.parse(createdAt), imageUrl: url(key) });

function projectView({ sourceKey, ...project }) {
    return {
        ...project,
        sourceUrl: sourceKey ? url(sourceKey) : null,
        pages: project.pages.map((page) => ({
            ...page,
            thumbUrl: page.thumbKey ? url(page.thumbKey) : null,
            versions: page.versions.map(versionView),
            candidates: page.candidates.map(versionView),
        })),
    };
}

function projectCard(project) {
    const page = project.pages[0];
    const current = page.versions.find((version) => version.id === page.currentVersionId);
    return {
        id: project.id,
        name: project.name,
        kind: project.kind,
        thumbUrl: url(page.thumbKey && current.source === "original" ? page.thumbKey : current.key),
        updatedAt: Date.parse(project.updatedAt),
        pageCount: project.pages.length,
    };
}

async function runHelper(args) {
    if (process.env.JEI_TEST_OCR && args[0] === "ocr") {
        return JSON.parse(process.env.JEI_TEST_OCR);
    }
    if (!existsSync(helper)) {
        throw new AppError("failed", "这个版本没有文字识别组件");
    }
    const { stdout } = await run(helper, args, { maxBuffer: 32 * 1024 * 1024 });
    return JSON.parse(stdout);
}

async function withTempFile(bytes, extension, use) {
    const file = join(tmpdir(), `jei-${randomUUID()}${extension}`);
    try {
        await writeFile(file, Buffer.from(bytes));
        return await use(file);
    } finally {
        await rm(file, { force: true });
    }
}

const actions = {
    account: () => account.refresh(),
    login: () => account.login((pending) => send("login-pending", pending)),
    cancelLogin: () => account.cancelLogin(),
    reopenLogin: () => account.reopen(),
    logout: () => account.logout(),
    openTopup: () => account.topup(),

    async pickFile() {
        const result = await dialog.showOpenDialog(window, {
            properties: ["openFile"],
            filters: [{ name: "图片和 PDF", extensions: ["png", "jpg", "jpeg", "webp", "heic", "heif", "tif", "tiff", "bmp", "gif", "pdf"] }],
        });
        if (result.canceled) {
            throw new AppError("cancelled", "没有选择文件");
        }
        return { name: basename(result.filePaths[0]), bytes: await readFile(result.filePaths[0]) };
    },
    /** HEIC、TIFF 等浏览器打不开的格式，用 macOS 自带的 sips 转成 PNG。 */
    convertImage({ name, bytes }) {
        if (process.platform !== "darwin") {
            throw new AppError("unsupported_file", "不支持这种图片格式");
        }
        return withTempFile(bytes, extname(name) || ".img", async (file) => {
            const output = `${file}.png`;
            try {
                await run("/usr/bin/sips", ["-s", "format", "png", file, "--out", output]);
                return await readFile(output);
            } catch {
                throw new AppError("unsupported_file", "不支持这种图片格式");
            } finally {
                await rm(output, { force: true });
            }
        });
    },
    putImage: ({ bytes, type }) => images.put(Buffer.from(bytes), type),

    projects: async () => (await projects.list()).map(projectCard),
    project: async (id) => projectView(await projects.read(id)),
    createProject: async (input) => projectCard(await projects.create(input)),
    renameProject: async ({ id, name }) => projectCard(await projects.rename(id, name)),
    duplicateProject: async (id) => projectCard(await projects.duplicate(id)),
    deleteProject: (id) => projects.remove(id),
    addVersions: async ({ projectId, pageId, items, candidate }) =>
        (await projects.addVersions(projectId, pageId, items, candidate)).map(versionView),
    commitCandidate: async ({ pageId, versionId }) => versionView(await projects.commit(pageId, versionId)),
    setCurrentVersion: async ({ pageId, versionId }) => {
        await projects.setCurrent(pageId, versionId);
    },

    models: () => pricing.list(),
    estimate: (input) => pricing.estimate(input),
    async generate({ jobId, ...input }) {
        const controller = new AbortController();
        running.set(jobId, controller);
        try {
            const sources = await Promise.all(input.images.map((key) => images.read(key)));
            const outputs = await generate(account.kit, { ...input, images: sources }, controller.signal);
            return await Promise.all(
                outputs.map(async ({ bytes, type }) => {
                    const key = await images.put(bytes, type);
                    return { key, imageUrl: url(key) };
                }),
            );
        } catch (error) {
            if (error.code === "model_unavailable") {
                pricing.block(input.model);
            }
            throw error;
        } finally {
            running.delete(jobId);
            await Promise.allSettled(input.images.map((key) => images.delete(key)));
        }
    },
    cancelJob: (jobId) => running.get(jobId)?.abort(),

    recognize: (bytes) => withTempFile(bytes, ".png", (file) => runHelper(["ocr", file])),
    /** 常用字体排在前面，第一个是界面的默认字体。 */
    async fonts() {
        const common = ["PingFang SC", "Songti SC", "Kaiti SC", "Helvetica Neue", "Arial", "Times New Roman"];
        const all = await runHelper(["fonts"]).catch(() => common);
        return [...common.filter((name) => all.includes(name)), ...all.filter((name) => !common.includes(name))];
    },

    async pickSavePath({ name, extension }) {
        const safe = name.replace(/[/\\:]/g, "-");
        const result = await dialog.showSaveDialog(window, { defaultPath: join(app.getPath("downloads"), `${safe}.${extension}`) });
        if (result.canceled) {
            throw new AppError("cancelled", "已取消导出");
        }
        return result.filePath;
    },
    async writeExport({ path, bytes }) {
        if (!exportPaths.delete(path)) {
            throw new AppError("failed", "请重新选择保存位置");
        }
        await writeFile(path, Buffer.from(bytes));
        return { path };
    },
    revealInFinder: (path) => shell.showItemInFolder(path),

    settings: () => settings,
    async saveSettings(patch) {
        const allowed = Object.fromEntries(Object.entries(patch).filter(([key]) => ["model", "count", "theme"].includes(key)));
        return saveSettings(allowed);
    },
    /** 返回新位置；没选就返回空值。 */
    async chooseFolder() {
        const result = await dialog.showOpenDialog(window, { properties: ["openDirectory", "createDirectory"] });
        if (result.canceled) {
            return null;
        }
        await saveSettings({ folder: join(result.filePaths[0], "Just Edit It") });
        const { response } = await dialog.showMessageBox(window, {
            message: "重新打开软件后，新作品会存到这里",
            detail: `${settings.folder}\n\n已有作品留在原来的位置，不会移动或删除。`,
            buttons: ["现在重新打开", "稍后"],
            cancelId: 1,
        });
        if (response === 0) {
            app.relaunch();
            app.quit();
        }
        return settings.folder;
    },
    checkUpdate() {
        const latest = induction.availableUpdate();
        if (latest) {
            induction.openUpdate();
        }
        return { current: app.getVersion(), latest: latest || app.getVersion(), available: Boolean(latest) };
    },
    about: () => charter.showAbout(window),
    licenses: async () => JSON.parse(await readFile(join(root, "licenses.json"), "utf8")),
    openBrowserLicenses: () => shell.openPath(join(app.isPackaged ? process.resourcesPath : join(root, "node_modules/electron/dist"), "LICENSES.chromium.html")),
};

// 只允许写到用户刚在保存框里选的位置。
const exportPaths = new Set();
const pickSavePath = actions.pickSavePath;
actions.pickSavePath = async (input) => {
    const path = process.env.JEI_TEST_EXPORT || (await pickSavePath(input));
    exportPaths.add(path);
    return path;
};

ipcMain.handle("jei", async (event, name, input) => {
    try {
        if (!event.senderFrame?.url.startsWith("app://jei/") || !Object.hasOwn(actions, name)) {
            throw new AppError("failed", "不允许的操作");
        }
        return { value: await actions[name](input) };
    } catch (error) {
        const { code, message } = toAppError(error);
        return { error: { code, message } };
    }
});

const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

async function serve(request) {
    const { pathname } = new URL(request.url);
    const path = decodeURIComponent(pathname);
    if (path.startsWith("/image/")) {
        return images.read(path.slice(7)).then(
            ({ bytes, type }) => new Response(bytes, { headers: { "content-type": type } }),
            () => new Response("Not found", { status: 404 }),
        );
    }
    // 真实接口替换界面里的 mock；图片引擎和 PDF 库单独放在 /bridge 和 /vendor。
    let file;
    if (path === "/js/bridge.js") {
        file = join(root, "bridge/bridge.js");
    } else if (path === "/cdk/adslot.js") {
        file = join(root, "lib", normalize(path));
    } else if (path.startsWith("/bridge/")) {
        file = join(root, normalize(path));
    } else if (path.startsWith("/vendor/")) {
        const name = path.slice(8);
        const base = name === "pdf-lib.js" ? "pdf-lib/dist/pdf-lib.esm.min.js" : `pdfjs-dist/${normalize(name)}`;
        file = join(root, "node_modules", base);
    } else {
        file = join(root, "ui", normalize(path === "/" ? "/index.html" : path));
    }
    if (!file.startsWith(root + sep) || !existsSync(file)) {
        return new Response("Not found", { status: 404 });
    }
    const response = await net.fetch(pathToFileURL(file).href);
    const type = types[extname(file)];
    return new Response(response.body, { headers: type ? { "content-type": `${type}; charset=utf-8` } : {} });
}

async function start() {
    settings = { ...defaults, ...JSON.parse(await readFile(settingsFile, "utf8").catch(() => "{}")) };
    if (process.env.JEI_USER_DATA) {
        settings.folder = join(userData, "works");
    }
    nativeTheme.themeSource = settings.theme;
    images = new Images(join(settings.folder, "images"));
    projects = new Projects({ dir: join(settings.folder, "projects"), removeImage: (key) => images.delete(key) });
    // 0.2.4 及以前的后台服务目录，里面有一份登录密钥，现在用不到了。
    await rm(join(userData, "service"), { recursive: true, force: true });
    // 登录密钥放在软件自己的目录；作品文件夹可能会同步或分享，只放作品。
    account = new Account({
        file: join(userData, "account.json"),
        server,
        openUrl: (target) => (process.env.JEI_USER_DATA ? undefined : shell.openExternal(target)),
        onChange: (view) => send("account-changed", view),
        ...(process.env.JEI_HOME && { hubDir: process.env.JEI_HOME, hubInstalled: () => existsSync(join(process.env.JEI_HOME, "hub.app")), pollMs: 100 }),
    });
    account.kit.onLowBalance = (alert) => showBalanceAlert(electron, alert, { lang: "zh-Hans", topupURL: account.kit.topupURL });
    account.kit.onBalanceRestored = () => clearBalanceAlert(electron);
    // 断网也能打开软件，手动工具照常可用。
    await account.start();
    protocol.handle("app", serve);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    Menu.setApplicationMenu(
        Menu.buildFromTemplate([
            {
                label: app.name,
                submenu: [
                    { label: `关于 ${app.name}`, click: actions.about },
                    { type: "separator" },
                    ...["services", "hide", "hideOthers", "unhide"].map((role) => ({ role })),
                    { type: "separator" },
                    { role: "quit" },
                ],
            },
            ...["fileMenu", "editMenu", "viewMenu", "windowMenu"].map((role) => ({ role })),
        ]),
    );
    // 署名和法律文件。首次打开先请用户同意，不同意就退出，所以要在主窗口之前。
    if (!process.env.JEI_USER_DATA) {
        const resources = app.isPackaged ? process.resourcesPath : root;
        const agreed = await charter.adopt({
            app,
            dialog,
            shell,
            BrowserWindow,
            file: join(resources, "charter.json"),
            legalDir: join(resources, "legal"),
            expectedSha256: require("../package.json").charterSha256,
        });
        if (!agreed) {
            return;
        }
    }
    // 登记到 CREADUCK-API，并按它的设置显示或收起程序坞图标。测试时不碰真实目录。
    if (!process.env.JEI_USER_DATA) {
        induction.adopt({ app, Menu, shell, dialog, summary: "AI 改图 · 招牌和扫描件改字", category: "图像", capabilities: ["改图", "抠图"], fallback: () => true });
    }
    ready = true;
    await openWindow();
}

async function openWindow() {
    window = new BrowserWindow({
        title: "Just Edit It",
        width: 1280,
        height: 840,
        minWidth: 960,
        minHeight: 640,
        show: false,
        titleBarStyle: "hiddenInset",
        webPreferences: { preload: join(root, "main/preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    // 广告总开关由 CREADUCK-API 写在本机，没有就是关。
    adslot.attach(window.webContents, process.env.JEI_HOME && { file: join(process.env.JEI_HOME, "ads.json") });
    window.webContents.on("will-navigate", (event) => {
        if (!event.url.startsWith("app://jei/")) {
            event.preventDefault();
        }
    });
    window.webContents.setWindowOpenHandler(({ url: target }) => {
        if (/^https:\/\//.test(target)) {
            void shell.openExternal(target);
        }
        return { action: "deny" };
    });
    window.on("close", (event) => {
        if (!running.size) {
            return;
        }
        const choice = dialog.showMessageBoxSync(window, {
            message: "AI 还在改图，现在关闭吗？",
            detail: "关闭后这次的结果会丢掉，可能仍然扣积分。",
            buttons: ["继续等", "关闭"],
            cancelId: 0,
        });
        if (choice === 0) {
            event.preventDefault();
        }
    });
    window.once("ready-to-show", () => window?.show());
    window.on("closed", () => {
        window = null;
    });
    await window.loadURL(process.env.JEI_PAGE || "app://jei/");
}

if (app.requestSingleInstanceLock()) {
    app.on("second-instance", () => {
        window?.show();
        window?.focus();
    });
    app.on("activate", () => {
        if (!window && ready) {
            void openWindow();
        }
    });
    app.on("window-all-closed", () => app.quit());
    app.on("will-quit", () => {
        account?.stop();
        induction.stop();
    });
    app.whenReady()
        .then(start)
        .catch((error) => {
            console.error(error);
            dialog.showErrorBox("Just Edit It 没有启动成功", toAppError(error).message);
            app.quit();
        });
} else {
    app.quit();
}
