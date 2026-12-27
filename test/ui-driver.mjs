// 界面测试的公共部分：启动软件，用真实鼠标事件操作。run-ui.mjs 和 run-ui-2.mjs 共用。
import { app } from "electron";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { startFake } from "./fake-server.mjs";

const home = mkdtempSync(join(tmpdir(), "jei-ui-"));
const shots = process.argv.at(-1).startsWith("/") ? process.argv.at(-1) : null;
const fake = await startFake();
mkdirSync(join(home, "hub.app"));
writeFileSync(join(home, "hub.key"), "hubA");
const exported = join(home, "out.png");
Object.assign(process.env, { JEI_SERVER: fake.url, JEI_USER_DATA: join(home, "data"), JEI_HOME: home, JEI_TEST_EXPORT: exported });
let failed = 0;
// 识别文字用固定结果，真正的识别在 Mac 上另测。
process.env.JEI_TEST_OCR = JSON.stringify([{ text: "营业时间 09:00", x: 4, y: 2, width: 420, height: 70, rotation: 0.2 }]);

app.once("browser-window-created", (_event, window) => {
    const page = window.webContents;
    page.on("console-message", (event) => event.level === "error" && (failed++, console.log("  [页面报错]", event.message)));
    page.once("did-finish-load", () => run(window, page).catch((error) => (failed++, console.log("中断", error))).finally(() => app.quit()));
});

async function run(window, page) {
    const js = (code) => page.executeJavaScript(code);
    const until = async (code, what) => {
        for (let i = 0; i < 100; i++) {
            if (await js(`Boolean(${code})`)) return;
            await sleep(100);
        }
        throw new Error(`等不到：${what}\n页面文字：${await js("document.body.innerText.slice(0, 600)")}`);
    };
    const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const type = (selector, value) => js(`{ const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }`);
    const text = (selector) => js(`document.querySelector(${JSON.stringify(selector)})?.innerText`);
    const shot = async (name) => shots && writeFileSync(join(shots, `${name}.png`), (await page.capturePage()).toPNG());
    const pixel = (x, y) => js(`[...document.querySelector(".sheet canvas").getContext("2d").getImageData(${x}, ${y}, 1, 1).data]`);
    // 图片坐标换成屏幕坐标，用真实鼠标事件拖动。
    const drag = async (x1, y1, x2, y2) => {
        const box = await js(`(() => { const c = document.querySelector(".sheet canvas"), b = c.getBoundingClientRect(); return { x: b.x, y: b.y, k: b.width / c.width }; })()`);
        const at = (x, y) => ({ x: Math.round(box.x + x * box.k), y: Math.round(box.y + y * box.k) });
        page.sendInputEvent({ type: "mouseDown", ...at(x1, y1), button: "left", clickCount: 1 });
        for (let i = 1; i <= 5; i++) {
            page.sendInputEvent({ type: "mouseMove", ...at(x1 + ((x2 - x1) * i) / 5, y1 + ((y2 - y1) * i) / 5), button: "left", modifiers: ["leftButtonDown"] });
        }
        page.sendInputEvent({ type: "mouseUp", ...at(x2, y2), button: "left", clickCount: 1 });
        await sleep(200);
    };
    const step = async (name, action) => {
        try {
            await action();
            console.log(`✓ ${name}`);
        } catch (error) {
            failed++;
            console.log(`✗ ${name}\n  ${error.message}`);
            await shot(`失败-${name}`);
        }
    };
    const versions = () => js(`document.querySelectorAll(".versions button").length`);
    const idle = () => until(`!document.querySelector("nav").inert && document.querySelector("#apply") && !document.querySelector("#apply").disabled`, "操作结束");
    const paid = () => fake.state.images.length;

    await scenario({ js, until, click, type, text, shot, pixel, drag, step, versions, idle, paid, page, home, exported, fake });
    console.log(failed ? `${failed} 项没通过` : "全部通过");
}
app.on("quit", () => {
    try {
        rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (error) {
        console.log("临时目录没有清干净", error.code); // 不抛出，否则 Electron 会弹窗卡住
    }
    process.exitCode = failed ? 1 : 0;
    fake.close();
});
setTimeout(() => app.exit(2), 110000).unref();

let scenario;
export async function start(steps) {
    scenario = steps;
    await import("../main/main.mjs");
}
