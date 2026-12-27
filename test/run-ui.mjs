// 第 1 期流程：登录跟随、打开图片、框选、AI 改字、挑图、排字、撤销、导出。
// 用法：npx electron test/run-ui.mjs [截图目录]
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { nativeImage } from "electron";
import { start } from "./ui-driver.mjs";

await start(async ({ js, until, click, type, text, shot, pixel, drag, step, versions, idle, paid, page, home, exported, fake }) => {
    await step("自动登录并进入首页", async () => {
        await until(`document.querySelector("#drop")`, "首页");
        assert.match(await text("#balance"), /50 积分/);
        assert.equal(await js(`Boolean(document.querySelector("#playground select"))`), false, "不该有模拟切换器");
        await shot("首页空");
    });
    await step("拖入招牌照片", async () => {
        await js(`fetch("assets/shop.jpg").then((r) => r.blob()).then((blob) => {
            const data = new DataTransfer(); data.items.add(new File([blob], "我的店招.jpg", { type: "image/jpeg" }));
            document.querySelector("#drop").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
        })`);
        await until(`document.querySelector(".versions button")`, "工作台");
        await idle();
        await shot("工作台");
    });
    await step("框选、AI 改字、两张里挑一张，选区外不变", async () => {
        const before = await pixel(100, 800);
        await click('[data-tool="text"]');
        await type("#words", "晴屿花房");
        await drag(490, 160, 950, 265);
        await type("#count", "2");
        await until(`/5\\.4/.test(document.querySelector("#cost").innerText) || /6\\.9/.test(document.querySelector("#cost").innerText)`, `报价，当前 ${await text("#cost")}`);
        await idle();
        await click("#apply");
        await until(`document.querySelector("dialog.picking")`, "挑图窗口");
        await shot("挑图");
        await click(".picks button");
        await until(`document.querySelectorAll(".versions button").length === 2`, "新版本");
        await idle();
        assert.equal(paid(), 2);
        assert.deepEqual(await pixel(100, 800), before);
        assert.deepEqual((await pixel(700, 210)).slice(0, 3), [0, 200, 0]);
        assert.match(await text("#review"), /1 张/);
        await shot("改字后");
    });
    await step("挑图时按 Esc，图还能找回来", async () => {
        const count = await versions();
        await js(`document.querySelector("#review").click()`);
        await until(`document.querySelector("dialog.picking")`, "待挑选");
        await js(`document.querySelector("dialog.picking").dispatchEvent(new Event("cancel", { cancelable: true }))`);
        assert.equal(await versions(), count);
        assert.match(await text("#review"), /1 张/);
        await click("#review");
        await click(".picks button");
        await until(`document.querySelectorAll(".versions button").length === ${count + 1}`, "挑回来的版本");
        await until(`!document.querySelector("#review")`, "待挑选清空");
        assert.equal(paid(), 2, "没有重新生成");
    });
    await step("撤销和重做", async () => {
        await click("#undo");
        await until(`document.querySelector(".versions button").getAttribute("aria-pressed") === "true"`, "回到原图");
        await idle();
        assert.notDeepEqual((await pixel(700, 210)).slice(0, 3), [0, 200, 0]);
    });
    await step("直接排字：旋转后预览和结果一致，不消耗积分", async () => {
        await click('[data-tool="text"]');
        await click('#textMode [data-v="manual"]');
        await type("#words", "晴屿花房");
        await type("#size", "80");
        await type("#rotation", "12");
        await drag(490, 160, 950, 265);
        await shot("排字预览");
        const preview = (await page.capturePage()).toBitmap();
        const count = await versions();
        await click("#apply");
        await until(`document.querySelectorAll(".versions button").length === ${count + 1}`, "排字版本");
        await idle();
        await shot("排字结果");
        assert.equal(paid(), 2);
        assert.equal(await text(`.versions button[aria-pressed="true"]`).then((t) => /直接排字/.test(t)), true);
        const result = (await page.capturePage()).toBitmap();
        const box = await js(`(() => { const b = document.querySelector(".sheet canvas").getBoundingClientRect(); return { x: b.x, y: b.y, k: b.width / 1440 }; })()`);
        const { width } = (await page.capturePage()).getSize();
        let differ = 0, total = 0;
        for (let y = 175; y < 250; y += 3) for (let x = 510; x < 930; x += 3) {
            const at = (Math.round(box.y + y * box.k) * width + Math.round(box.x + x * box.k)) * 4;
            total++;
            if (Math.abs(preview[at] - result[at]) + Math.abs(preview[at + 1] - result[at + 1]) > 120) differ++;
        }
        console.log(`  预览和结果明显不同的点：${((differ / total) * 100).toFixed(1)}%`);
        assert.ok(differ / total < 0.06);
    });
    await step("模糊", async () => {
        await click('[data-tool="blur"]');
        await drag(950, 650, 1130, 725);
        const count = await versions();
        await click("#apply");
        await until(`document.querySelectorAll(".versions button").length === ${count + 1}`, "模糊版本");
        await idle();
    });
    await step("抠图后能修边", async () => {
        await click('[data-tool="cutout"]');
        await type("#count", "1");
        await idle();
        const count = await versions();
        await click("#apply");
        await until(`document.querySelectorAll(".versions button").length === ${count + 1}`, "抠图版本");
        await idle();
        await until(`document.querySelector("#edgeApply")`, "修边工具");
        await click('#edge [data-v="restore"]');
        await type("#brush", "200");
        await drag(100, 500, 400, 500);
        await shot("抠图");
        await click("#edgeApply");
        await until(`document.querySelectorAll(".versions button").length === ${count + 2}`, "补回版本");
        await idle();
        assert.equal((await pixel(250, 500))[3], 255, "涂过的地方补回来");
        assert.equal((await pixel(250, 900))[3], 0, "没涂的地方仍透明");
    });
    await step("余额不足给出充值入口，不丢输入", async () => {
        await click('[data-tool="move"]');
        await type("#prompt", "没钱");
        await idle();
        await click("#apply");
        await until(`document.querySelector("#pay")`, "充值按钮");
        assert.equal(await js(`document.querySelector("#prompt").value`), "没钱");
    });
    await step("只列出中转站有的模型，没开通的自动换掉", async () => {
        const names = () => js(`[...document.querySelectorAll("#model option")].map((o) => o.textContent)`);
        assert.deepEqual(await names(), ["Seedream 5.5", "Seedream 5.0 Flash"]);
        await type("#prompt", "把招牌换成蓝色");
        await idle();
        fake.state.closed = "doubao-seedream-5.5";
        const count = await versions();
        await click("#apply");
        await until(`/已换成 Seedream 5.0 Flash/.test(document.querySelector("#feedback").innerText)`, "换模型提示");
        await shot("模型没开通");
        assert.deepEqual(await names(), ["Seedream 5.0 Flash"]);
        assert.doesNotMatch(await text("#feedback"), /Ark|account/);
        assert.equal(await js(`document.querySelector("#prompt").value`), "把招牌换成蓝色");
        await click('[data-tool="cutout"]');
        await until(`/智能抠图需要的模型/.test(document.querySelector("#feedback").innerText)`, "抠图提示");
        assert.equal(await js(`document.querySelector("#apply").disabled`), true);
        await click('[data-tool="move"]');
        await idle();
        assert.equal(await js(`document.querySelector("#model").value`), "doubao-seedream-5.0-flash");
        await type("#count", "1");
        await idle();
        await click("#apply");
        await until(`document.querySelectorAll(".versions button").length === ${count + 1}`, "换模型后出图");
        await idle();
    });
    await step("生成中取消", async () => {
        await type("#prompt", "慢慢来");
        await click("#apply");
        await until(`document.querySelector("#cancel")`, "取消按钮");
        await sleep(700);
        await click("#cancel");
        await until(`/已取消/.test(document.querySelector("#notice").innerText)`, "取消提示");
        await idle();
    });
    await step("导出 PNG", async () => {
        await click("#export");
        await until(`document.querySelector("dialog [type=submit]")`, "导出窗口");
        await shot("导出");
        await click("dialog [type=submit]");
        await until(`/导出完成/.test(document.querySelector("dialog")?.innerText)`, "导出完成");
        await js(`document.querySelector("dialog").close()`);
        for (let i = 0; i < 50 && !existsSync(exported); i++) await sleep(100);
        await sleep(200);
        assert.ok(nativeImage.createFromBuffer(readFileSync(exported)).getSize().width > 1000);
    });
    await step("触控板双指平移、捏合缩放", async () => {
        const box = () => js(`(() => { const b = document.querySelector(".sheet").getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width)]; })()`);
        const wheel = (options) => js(`document.querySelector(".viewport").dispatchEvent(new WheelEvent("wheel", ${JSON.stringify({ bubbles: true, cancelable: true, ...options })}))`);
        await click("#fit");
        const a = await box();
        await wheel({ deltaX: 20, deltaY: 30 });
        const b = await box();
        assert.deepEqual([a[0] - b[0], a[1] - b[1], b[2]], [20, 30, a[2]]);
        await wheel({ deltaY: -30, ctrlKey: true });
        assert.ok((await box())[2] > a[2]);
    });
    await step("回首页、设置、重新打开作品，修改都在", async () => {
        const count = await versions();
        await click("#back");
        await until(`document.querySelector("article")`, "作品卡片");
        await sleep(300);
        await shot("首页");
        await click("#prefs");
        await until(`document.querySelector("#licenses")`, "设置");
        await click('[data-theme-id="dark"]');
        await sleep(200);
        await shot("设置深色");
        await click("#licenses");
        await until(`/pdf-lib/.test(document.querySelector("dialog")?.innerText)`, "许可");
        await sleep(200);
        await shot("开源许可");
        await js(`document.querySelector("dialog").close()`);
        await click("#back");
        await until(`document.querySelector("article .project")`, "首页");
        await click("article .project");
        await until(`document.querySelectorAll(".versions button").length === ${count}`, "历史版本");
        await sleep(300);
        await shot("工作台深色");
    });
    await step("CREADUCK-API 退出后回到登录页，再登录自动进入", async () => {
        rmSync(join(home, "hub.key"));
        await until(`document.querySelector("#login")`, "登录页");
        await shot("登录");
        await click("#login");
        await until(`document.querySelector("#reopen")`, "等待登录");
        writeFileSync(join(home, "hub.key"), "hubB");
        await until(`document.querySelector("#drop")`, "首页");
    });
});
