// 在真实窗口里跑 app.test.js。用法：xvfb-run -a npx electron test/run-electron.mjs --no-sandbox
import { app } from "electron";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFake } from "./fake-server.mjs";

const home = mkdtempSync(join(tmpdir(), "jei-app-"));
const fake = await startFake();
mkdirSync(join(home, "hub.app"));
writeFileSync(join(home, "hub.key"), "hubA");
Object.assign(process.env, { JEI_SERVER: fake.url, JEI_USER_DATA: join(home, "data"), JEI_HOME: home, JEI_TEST_EXPORT: join(home, "out") });
let failed = 1;
app.once("browser-window-created", (_event, window) => {
    window.webContents.on("console-message", (event) => console.log("  [页面]", event.message));
    window.webContents.once("did-finish-load", async () => {
        try {
            failed = await window.webContents.executeJavaScript(readFileSync(new URL("app.test.js", import.meta.url), "utf8"));
            console.log(JSON.stringify(fake.state.images.map(({ prompt, ...rest }) => ({ ...rest, prompt: prompt.slice(0, 40) })), null, 0));
        } catch (error) {
            console.log("测试中断", error);
        }
        // 作品文件夹里不能有登录密钥。
        const files = readdirSync(join(home, "data/works"), { recursive: true, withFileTypes: true }).filter((item) => item.isFile());
        const leaked = files.filter((item) => readFileSync(join(item.parentPath, item.name)).includes("app1"));
        console.log(`作品文件 ${files.length} 个，含密钥 ${leaked.length} 个`);
        failed ||= leaked.length;
        app.quit();
    });
});
app.on("quit", () => {
    try {
        rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (error) {
        console.log("临时目录没有清干净", error.code); // 不抛出，否则 Electron 会弹窗卡住
    }
    process.exitCode = failed ? 1 : 0;
    fake.close();
});
setTimeout(() => app.exit(2), 100000).unref();
await import("../main/main.mjs");
