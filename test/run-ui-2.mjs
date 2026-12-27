// 第 2 期流程：调整、光效、修补、裁剪、扫描件改字、导出。
// 用法：npx electron test/run-ui-2.mjs [截图目录]
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { BrowserWindow } from "electron";
import { start } from "./ui-driver.mjs";

await start(async ({ js, until, click, type, text, shot, pixel, drag, step, versions, idle, paid, exported }) => {
    const open = (file, name, type) => js(`(${file}).then((bytes) => {
        const data = new DataTransfer(); data.items.add(new File([bytes], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }));
        document.querySelector("#drop").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
    })`);
    const size = () => text(".size");
    const applied = async (before) => {
        await until(`document.querySelectorAll(".versions button").length === ${before + 1}`, "新版本");
        await idle();
    };
    const save = async () => {
        rmSync(exported, { force: true });
        await click("dialog [type=submit]");
        await until(`/导出完成/.test(document.querySelector("dialog")?.innerText)`, "导出完成");
        await js(`document.querySelector("dialog").close()`);
        return readFileSync(exported);
    };

    await step("打开照片", async () => {
        await until(`document.querySelector("#drop")`, "首页");
        await open(`fetch("assets/shop.jpg").then((r) => r.arrayBuffer())`, "店招.jpg", "image/jpeg");
        await until(`document.querySelector(".versions button")`, "工作台");
        await idle();
    });
    await step("调整：边拖边看，单项复位，应用后和预览一致", async () => {
        await click("#adjustTab");
        await type("#brightness", "60");
        await type("#saturation", "-100");
        await click('[data-reset="saturation"]');
        await until(`!document.querySelector("#preview").hidden`, "预览");
        await sleep(300);
        await shot("调整");
        const preview = await js(`[...document.querySelector("#preview").getContext("2d").getImageData(600, 500, 1, 1).data]`);
        const before = await versions();
        await click("#apply");
        await applied(before);
        const result = await pixel(720, 600);
        assert.ok(preview.every((value, i) => Math.abs(value - result[i]) < 40), `${preview} / ${result}`);
        assert.equal(await js(`document.querySelector("#preview").hidden`), true);
        assert.equal(await js(`document.querySelector("#brightness").value`), "0");
        await click("#apply");
        await until(`document.querySelector("#feedback .error")`, "没有调整时的提示");
    });
    await step("光效：拖动光源、换颜色、应用", async () => {
        await click('[data-tool="light"]');
        await click('#preset [data-v="night"]');
        await type("#intensity", "90");
        await drag(720, 324, 300, 300);
        await sleep(300);
        await shot("光效");
        const dark = await pixel(1350, 1000);
        const before = await versions();
        await click("#apply");
        await applied(before);
        assert.ok((await pixel(1350, 1000))[0] < dark[0] - 20, "远处变暗");
    });
    await step("AI 重打光和修补都会先报价", async () => {
        await click('#lightMode [data-v="ai"]');
        await idle();
        assert.match(await text("#cost"), /预计 2\.7/);
        let before = await versions();
        await click("#apply");
        await applied(before);
        await click('[data-tool="repair"]');
        await click("#apply");
        await until(`document.querySelector("#feedback .error")`, "没涂抹时的提示");
        assert.equal(paid(), 1);
        await type("#brush", "80");
        await drag(1000, 690, 1100, 690);
        await until(`/3\\.45/.test(document.querySelector("#cost").innerText)`, "局部改图的报价");
        await idle();
        await shot("修补");
        before = await versions();
        await click("#apply");
        await applied(before);
        assert.equal(paid(), 2);
    });
    await step("裁剪：比例、拖角、旋转、拉直、透视", async () => {
        await click('[data-tool="crop"]');
        await click('#ratio [data-v="one"]');
        await drag(1260, 1080, 900, 720);
        await shot("裁剪");
        let before = await versions();
        await click("#apply");
        await applied(before);
        const side = parseInt(await size());
        assert.ok(Math.abs(side - 720) <= 3 && (await size()) === `${side} × ${side} px`, await size());
        await click("#undo");
        await idle();
        assert.equal(await size(), "1440 × 1080 px");
        before = await versions();
        await click("#turnRight");
        await applied(before);
        assert.equal(await size(), "1080 × 1440 px");
        await click("#undo");
        await idle();
        await type("#straighten", "10");
        await sleep(200);
        await shot("拉直");
        before = await versions();
        await click("#apply");
        await applied(before);
        const corner = await js(`(() => { const c = document.querySelector(".sheet canvas"), g = c.getContext("2d"); return [[2, 2], [c.width - 3, 2], [2, c.height - 3], [c.width - 3, c.height - 3]].map(([x, y]) => g.getImageData(x, y, 1, 1).data[3]); })()`);
        assert.ok(parseInt(await size()) < 1000, `拉直后应该变小：${await size()}`);
        assert.deepEqual(corner, [255, 255, 255, 255], "拉直后四角没有空白");
        await click("#undo");
        await idle();
        await click('#cropMode [data-v="corners"]');
        await drag(144, 108, 300, 200);
        await shot("透视");
        before = await versions();
        await click("#apply");
        await applied(before);
    });
    await step("导出 WebP，缩小一半", async () => {
        await click("#export");
        await click('#format [data-v="webp"]');
        await click('#scale [data-v="0.5"]');
        await shot("导出图片");
        const bytes = await save();
        assert.equal(bytes.subarray(8, 12).toString(), "WEBP");
        await click("#back");
        await until(`document.querySelector("#drop")`, "首页");
    });
    await step("打开 6 页 PDF，翻页", async () => {
        await open(
            `import("/vendor/pdf-lib.js").then(async ({ PDFDocument, rgb }) => {
                const pdf = await PDFDocument.create();
                for (let i = 1; i <= 6; i++) {
                    const canvas = document.createElement("canvas"); canvas.width = 1240; canvas.height = 1754;
                    const g = canvas.getContext("2d"); g.fillStyle = "#f6f1e4"; g.fillRect(0, 0, 1240, 1754); g.fillStyle = "#222";
                    g.font = "bold 64px sans-serif"; g.fillText("开店说明 第 " + i + " 页", 160, 220);
                    g.font = "44px sans-serif"; g.fillText("营业时间 09:00", 160, 400); g.fillText("周一休息，节假日照常", 160, 500);
                    const image = await pdf.embedJpg(await (await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.95))).arrayBuffer());
                    pdf.addPage([595, 842]).drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
                }
                return pdf.save();
            })`,
            "开店说明.pdf",
            "application/pdf",
        );
        await until(`document.querySelectorAll(".pages button").length === 6`, "6 页");
        await idle();
        assert.match(await text(".rights"), /有权修改/);
        assert.ok(await js(`(() => { const b = document.querySelector("#apply").getBoundingClientRect(); return b.bottom <= innerHeight; })()`), "应用按钮要看得见");
        await click('[data-page="2"]');
        await until(`document.querySelector('[data-page="2"]').getAttribute("aria-pressed") === "true"`, "第 3 页");
        await idle();
    });
    await step("框住一行，识别后改字，大小和位置接得上", async () => {
        // 1240 宽的扫描图按 200dpi 渲染成 1653 宽。
        const k = 1653 / 1240;
        await drag(150 * k, 355 * k, 640 * k, 420 * k);
        await until(`document.querySelector("#words").value === "营业时间 09:00"`, "识别结果");
        await sleep(200);
        const height = Number(await js(`document.querySelector("#size").value`));
        assert.ok(Math.abs(height - 44 * k) < 9, `字号 ${height}，应接近 ${Math.round(44 * k)}`);
        await type("#words", "营业时间 10:30");
        // 换字体后，原字应该仍然占原来那么宽。
        const fit = await js(`import("/bridge/bridge.js").then(({ matchText }) => {
            const ink = { width: 420, height: 50 }, text = "营业时间 09:00";
            return ["sans-serif", "DejaVu Serif", "DejaVu Sans Mono"].map((font) => {
                const { size, letterSpacing } = matchText(text, ink, { font, weight: 400 });
                const g = document.createElement("canvas").getContext("2d");
                g.font = '400 ' + size + 'px "' + font + '", "PingFang SC", sans-serif';
                g.letterSpacing = letterSpacing + "px";
                return Math.round(g.measureText(text).width);
            });
        })`);
        assert.ok(fit.every((width) => Math.abs(width - 420) < 30), `换字体后的宽度 ${fit}`);
        const setSize = (id, value) => js(`(() => { const e = document.querySelector("${id}"); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event("input", { bubbles: true })); })()`);
        await setSize("#size", 80);
        await setSize("#weight", "700");
        assert.equal(Number(await js(`document.querySelector("#size").value`)), 80, "自己调过的字号不能被改掉");
        await setSize("#size", height);
        await setSize("#weight", "400");
        await shot("扫描件改字");
        const before = await versions();
        await click("#apply");
        await applied(before);
        await shot("扫描件改字后");
        const paper = await pixel(1400, 520);
        const corner = await pixel(Math.round(158 * k), Math.round(360 * k));
        assert.ok(paper.every((value, i) => Math.abs(value - corner[i]) < 6), `底色 ${corner}，纸 ${paper}`);
        assert.match(await text('[data-page="2"]'), /已改/);
        assert.equal(paid(), 2, "不花积分");
    });
    await step("导出 PDF：选页、写错页码有提示", async () => {
        await click("#export");
        await type("#pageInput", "9");
        await click("dialog [type=submit]");
        await until(`/共 6 页/.test(document.querySelector("dialog .error").innerText)`, "页码提示");
        await type("#pageInput", "1,3-4");
        await shot("导出PDF");
        const bytes = await save();
        const count = await js(`import("/vendor/pdf-lib.js").then(async ({ PDFDocument }) => (await PDFDocument.load(Uint8Array.from(atob("${bytes.toString("base64")}"), (c) => c.charCodeAt(0)))).getPageCount())`);
        assert.equal(count, 3);
    });
    await step("小窗口下工具都够得到", async () => {
        const [window] = BrowserWindow.getAllWindows();
        window.setContentSize(960, 640);
        await sleep(400);
        const top = await js(`document.querySelector(".sheet").getBoundingClientRect().top - document.querySelector(".viewport").getBoundingClientRect().top`);
        assert.ok(top < 24, `缩小窗口后页首上方空了 ${top}px`);
        await shot("小窗口");
        const overflow = await js(`document.documentElement.scrollWidth > innerWidth || document.querySelector("nav").scrollHeight - document.querySelector("nav").clientHeight`);
        console.log("  工具栏超出高度", overflow);
        assert.notEqual(overflow, true);
        await js(`document.querySelector('[data-tool="crop"]').scrollIntoView()`);
    });
});
