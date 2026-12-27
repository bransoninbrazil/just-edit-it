(async () => {
    const api = await import("/js/bridge.js");
    const engine = await import("/bridge/engine.js");
    let failed = 0;
    const check = async (name, run) => {
        const start = performance.now();
        try {
            await run();
            console.log(`✓ ${name} (${Math.round(performance.now() - start)}ms)`);
        } catch (error) {
            failed++;
            console.log(`✗ ${name}: ${error.code || ""} ${error.stack || error.message}`);
        }
    };
    const equal = (actual, expected, note = "") => {
        if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${note} 应为 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
    };
    const near = (actual, expected, tolerance, note = "") => {
        if (!actual.every((value, i) => Math.abs(value - expected[i]) <= tolerance)) throw new Error(`${note} 应接近 ${expected}，实际 ${actual}`);
    };
    const rejects = async (promise, code) => {
        const error = await promise.then(() => null, (reason) => reason);
        equal(error?.code, code, `报错（${error?.message}）`);
    };
    const pixel = (canvas, x, y) => [...canvas.getContext("2d").getImageData(x, y, 1, 1).data];
    const paint = (width, height, draw) => {
        const canvas = engine.makeCanvas(width, height);
        draw(canvas.getContext("2d"));
        return canvas;
    };
    const fill = (width, height, color) => paint(width, height, (ctx) => { ctx.fillStyle = color; ctx.fillRect(0, 0, width, height); });
    const file = async (canvas, name, type) => new File([await engine.toBlob(canvas, type)], name);
    const halves = paint(400, 300, (ctx) => {
        ctx.fillStyle = "#f00"; ctx.fillRect(0, 0, 200, 300);
        ctx.fillStyle = "#00f"; ctx.fillRect(200, 0, 200, 300);
    });
    const one = (source, operation, reference) => engine.applyOperations(source, [operation], reference);

    await check("高斯模糊只影响选区，边缘不变透明", async () => {
        const out = await one(halves, { type: "blur", mode: "gaussian", strength: 100, region: { type: "rect", x: 0, y: 0, width: 400, height: 150 } });
        const middle = pixel(out, 200, 75);
        near([middle[0], middle[2]], [127, 127], 25);
        near(pixel(out, 0, 0), [255, 0, 0, 255], 3);
        equal(pixel(out, 199, 200), [255, 0, 0, 255]);
    });
    await check("马赛克成块", async () => {
        const noisy = paint(200, 200, (ctx) => { for (let i = 0; i < 200; i += 2) { ctx.fillStyle = "#000"; ctx.fillRect(i, 0, 1, 200); } });
        const base = await engine.applyOperations(fill(200, 200, "#fff"), []);
        base.getContext("2d").drawImage(noisy, 0, 0);
        near(pixel(await one(base, { type: "blur", mode: "mosaic", strength: 100 }), 100, 100), [128, 128, 128, 255], 12);
    });
    await check("笔刷蒙版两种格式都能用", async () => {
        for (const back of ["#000", null]) {
            const brush = paint(400, 300, (ctx) => { if (back) { ctx.fillStyle = back; ctx.fillRect(0, 0, 400, 300); } ctx.fillStyle = "#fff"; ctx.fillRect(50, 60, 20, 30); });
            equal(engine.maskBounds(await engine.regionMask({ type: "mask", dataUrl: brush.toDataURL() }, 400, 300)), { x: 50, y: 60, width: 20, height: 30 });
        }
    });
    await check("排字：位置、颜色、旋转、换行", async () => {
        const white = fill(400, 300, "#fff");
        const text = { type: "text", text: "HHHHHHHH", x: 100, y: 100, width: 200, height: 60, font: "sans-serif", size: 50, weight: 700, color: "#ff0000", align: "center", lineHeight: 1.2 };
        const ink = async (operation) => {
            const { data } = (await one(white, operation)).getContext("2d").getImageData(0, 0, 400, 300);
            let box = [400, 300, 0, 0];
            for (let i = 0; i < data.length; i += 4) if (data[i + 1] < 128) { const x = (i / 4) % 400, y = Math.floor(i / 1600); box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)]; }
            return box;
        };
        const flat = await ink({ ...text, text: "HHH" });
        if (flat[0] < 100 || flat[2] > 300 || flat[1] < 100 || flat[3] > 160) throw new Error(`超出文字框 ${flat}`);
        near([(flat[0] + flat[2]) / 2], [200], 3, "居中");
        const turned = await ink({ ...text, text: "HHH", rotation: 90 });
        if (turned[3] - turned[1] <= turned[2] - turned[0]) throw new Error(`没有旋转 ${turned}`);
        const wrapped = await ink({ ...text, text: "一二三四五六七八", height: 180 });
        if (wrapped[3] - wrapped[1] < 70) throw new Error(`没有换行 ${wrapped}`);
        const corners = [{ x: 50, y: 50 }, { x: 150, y: 80 }, { x: 150, y: 120 }, { x: 50, y: 150 }];
        const warped = await ink({ ...text, text: "HHH", corners });
        if (warped[0] < 50 || warped[2] > 150 || warped[1] < 50 || warped[3] > 150) throw new Error(`透视超出 ${warped}`);
    });
    await check("自动盖字：纸张渐变底色能接上", async () => {
        const paper = paint(400, 300, (ctx) => {
            const g = ctx.createLinearGradient(0, 0, 400, 0); g.addColorStop(0, "#f0e8d0"); g.addColorStop(1, "#d0c8b0");
            ctx.fillStyle = g; ctx.fillRect(0, 0, 400, 300);
        });
        const written = engine.copy(paper);
        written.getContext("2d").fillRect(150, 120, 100, 40);
        const out = await one(written, { type: "cover", region: { type: "rect", x: 140, y: 110, width: 120, height: 60 }, fill: "auto" });
        for (const x of [142, 200, 258]) near(pixel(out, x, 140), pixel(paper, x, 140), 4, `x=${x}`);
    });
    await check("裁剪、旋转和透视校正", async () => {
        const cut = await one(halves, { type: "crop", x: 150, y: 50, width: 100, height: 80 });
        equal([cut.width, cut.height, pixel(cut, 10, 10), pixel(cut, 90, 10)], [100, 80, [255, 0, 0, 255], [0, 0, 255, 255]]);
        const turned = await one(halves, { type: "crop", x: 150, y: 100, width: 100, height: 100, rotation: 90 });
        equal([pixel(turned, 50, 90), pixel(turned, 50, 10)], [[255, 0, 0, 255], [0, 0, 255, 255]]);
        const corners = [{ x: 100, y: 50 }, { x: 300, y: 80 }, { x: 300, y: 220 }, { x: 100, y: 250 }];
        const straight = await one(halves, { type: "crop", corners });
        equal([straight.height, pixel(straight, 5, 100), pixel(straight, straight.width - 5, 100)], [200, [255, 0, 0, 255], [0, 0, 255, 255]]);
    });
    await check("调整：0 不变，亮度、饱和度方向正确", async () => {
        const source = fill(20, 20, "#a06040");
        equal(pixel(await one(source, { type: "adjust" }), 5, 5), [160, 96, 64, 255]);
        if (pixel(await one(source, { type: "adjust", brightness: 50 }), 5, 5)[0] <= 160) throw new Error("没有变亮");
        const gray = pixel(await one(source, { type: "adjust", saturation: -100 }), 5, 5);
        near([gray[0] - gray[1], gray[1] - gray[2]], [0, 0], 1);
        await one(source, { type: "adjust", sharpness: 80, contrast: 30, highlights: -40, shadows: 40, temperature: 30 });
    });
    await check("光效：光源处比远处亮", async () => {
        const out = await one(fill(400, 300, "#808080"), { type: "light", preset: "night", x: 100, y: 100, radius: 150, intensity: 80 });
        if (pixel(out, 100, 100)[0] <= pixel(out, 380, 280)[0] + 40) throw new Error("光照没有差别");
    });
    await check("擦除和补回边缘", async () => {
        const region = { type: "rect", x: 0, y: 0, width: 100, height: 100 };
        const erased = await one(halves, { type: "erase", region });
        equal(pixel(erased, 50, 50)[3], 0);
        equal(pixel(await one(erased, { type: "restore", region }, halves), 50, 50), [255, 0, 0, 255]);
    });

    let work;
    let page;
    await check("账号自动跟随 CREADUCK-API", async () => {
        const info = await api.account();
        equal([info.loggedIn, info.email, info.managedByHub], [true, "a@x", true]);
    });
    await check("打开图片并列出作品", async () => {
        work = await api.openFile(await file(fill(1200, 900, "#c00"), "招牌.png"));
        equal([work.name, work.kind, work.pageCount], ["招牌", "image", 1]);
        const opened = await api.project(work.id);
        page = opened.pages[0];
        equal([page.width, page.height, page.versions.length], [1200, 900, 1]);
        equal((await api.projects()).length, 1);
        near(pixel(await engine.loadCanvas(page.versions[0].imageUrl), 5, 5), [204, 0, 0, 255], 0);
    });
    await check("局部 AI 改图：选区外的像素完全不变，尺寸不变", async () => {
        const region = { type: "rect", x: 500, y: 400, width: 200, height: 100 };
        const stages = [];
        const { candidates, creditsSpent } = await api.aiEdit({ projectId: work.id, pageId: page.id, action: "replace_text", prompt: "小黄鸭", region, model: "doubao-seedream-5.5", count: 2, onProgress: (p) => stages.push(p) });
        equal(candidates.length, 2);
        if (stages.at(-1) !== 100 || stages.some((value, i) => value < stages[i - 1])) throw new Error(`进度倒退 ${stages}`);
        equal(creditsSpent, 6.9, "积分");
        const canvas = await engine.loadCanvas(candidates[0].imageUrl);
        equal([canvas.width, canvas.height], [1200, 900]);
        near(pixel(canvas, 600, 450), [0, 200, 0, 255], 1, "选区内");
        equal([pixel(canvas, 470, 450), pixel(canvas, 100, 100)], [[204, 0, 0, 255], [204, 0, 0, 255]], "选区外");
        let current = (await api.project(work.id)).pages[0];
        equal([current.versions.length, current.candidates.length], [1, 2], "挑选前");
        await api.commitCandidate(page.id, candidates[1].id);
        current = (await api.project(work.id)).pages[0];
        equal([current.versions.length, current.currentVersionId], [2, candidates[1].id], "挑选后");
    });
    await check("抠图得到透明底，补回能找到抠图前的图", async () => {
        const { candidates } = await api.aiEdit({ projectId: work.id, pageId: page.id, versionId: page.versions[0].id, action: "cutout", model: "doubao-seedream-5.5" });
        await api.commitCandidate(page.id, candidates[0].id);
        equal(pixel(await engine.loadCanvas(candidates[0].imageUrl), 10, 10)[3], 0);
        const fixed = await api.applyEdits({ projectId: work.id, pageId: page.id, versionId: candidates[0].id, operations: [{ type: "restore", region: { type: "rect", x: 0, y: 0, width: 50, height: 50 } }] });
        near(pixel(await engine.loadCanvas(fixed.imageUrl), 10, 10), [204, 0, 0, 255], 1);
    });
    await check("手动修改新增版本，可切回旧版本", async () => {
        const saved = await api.applyEdits({ projectId: work.id, pageId: page.id, versionId: page.versions[0].id, operations: [{ type: "blur", mode: "gaussian", strength: 20 }, { type: "crop", x: 0, y: 0, width: 600, height: 400 }] });
        equal([saved.width, saved.height, saved.label, saved.source], [600, 400, "高斯模糊、裁剪", "manual"]);
        await api.setCurrentVersion(page.id, page.versions[0].id);
        equal((await api.project(work.id)).pages[0].currentVersionId, page.versions[0].id);
    });
    await check("余额不足、取消、空要求都有明确报错", async () => {
        const base = { projectId: work.id, pageId: page.id, model: "doubao-seedream-5.5" };
        await rejects(api.aiEdit({ ...base, prompt: "没钱" }), "insufficient_balance");
        await rejects(api.aiEdit({ ...base, prompt: " " }), "failed");
        const controller = new AbortController();
        await rejects(api.aiEdit({ ...base, prompt: "取消", signal: controller.signal, onProgress: (p) => p === 10 && controller.abort() }), "cancelled");
        const late = new AbortController();
        const started = performance.now();
        await rejects(api.aiEdit({ ...base, prompt: "慢慢来", signal: late.signal, onProgress: (p) => p === 10 && setTimeout(() => late.abort(), 400) }), "cancelled");
        if (performance.now() - started > 2500) throw new Error("取消后还在等结果");
    });
    await check("副本独立，删除原作品不影响副本", async () => {
        const twin = await api.duplicateProject(work.id);
        const other = await api.openFile(await file(halves, "临时.webp", "image/webp"));
        const leftover = (await api.project(other.id)).pages[0].versions[0].imageUrl;
        await api.deleteProject(other.id);
        equal((await fetch(leftover)).ok, false, "图片文件也要删掉");
        await rejects(api.project(other.id), "failed");
        const pages = (await api.project(twin.id)).pages;
        if (pages[0].id === page.id) throw new Error("副本和原作品的页面 id 重复");
        await api.deleteProject(work.id);
        await engine.loadCanvas(pages[0].versions[0].imageUrl);
        work = twin;
    });
    await check("导出图片", async () => {
        const { path } = await api.exportProject({ projectId: work.id, format: "jpg", scale: 0.5, quality: 80 });
        if (!path) throw new Error("没有路径");
    });
    await check("PDF：打开、改一页、导出后再打开", async () => {
        const { PDFDocument, rgb } = await import("/vendor/pdf-lib.js");
        const pdf = await PDFDocument.create();
        for (const color of [rgb(1, 0, 0), rgb(0, 1, 0), rgb(0, 0, 1)]) pdf.addPage([300, 400]).drawRectangle({ x: 0, y: 0, width: 300, height: 400, color });
        const scan = await api.openFile(new File([await pdf.save()], "资料.pdf"));
        equal([scan.kind, scan.pageCount], ["pdf", 3]);
        const second = (await api.project(scan.id)).pages[1];
        near([second.width, second.height], [833, 1111], 1);
        await api.applyEdits({ projectId: scan.id, pageId: second.id, operations: [{ type: "cover", fill: "#ffffff", region: { type: "rect", x: 0, y: 0, width: 400, height: 400 } }] });
        const progress = [];
        await api.exportProject({ projectId: scan.id, format: "pdf", onProgress: (p) => progress.push(p.done) });
        equal(progress, [1, 2, 3]);
        await rejects(api.exportProject({ projectId: scan.id, format: "png" }), "failed");
    });
    await check("PDF 没有内嵌字体也能显示文字", async () => {
        const { PDFDocument, StandardFonts } = await import("/vendor/pdf-lib.js");
        for (const name of ["Helvetica", "HelveticaBold", "TimesRoman", "Courier", "Symbol", "ZapfDingbats"]) {
            const pdf = await PDFDocument.create();
            const font = await pdf.embedFont(StandardFonts[name]);
            const text = String.fromCodePoint(...font.getCharacterSet().slice(40, 48));
            pdf.addPage([300, 100]).drawText(text, { x: 20, y: 40, size: 30, font });
            const file = await api.openFile(new File([await pdf.save()], `${name}.pdf`));
            const canvas = await engine.loadCanvas((await api.project(file.id)).pages[0].versions[0].imageUrl);
            const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
            let dark = 0;
            for (let at = 0; at < data.length; at += 4) dark += data[at] < 128;
            if (dark < 500) throw new Error(`${name} 没有显示出来（${dark}）`);
            await api.deleteProject(file.id);
        }
    });
    await check("坏文件报错清楚", async () => {
        await rejects(api.openFile(new File(["%PDF-1.4 broken"], "坏.pdf")), "unsupported_file");
        await rejects(api.openFile(new File(["hello"], "a.txt")), "unsupported_file");
    });
    await check("模型、价格、设置", async () => {
        equal((await api.models())[0].creditsPerImage, 1.95);
        equal(await api.estimate({ action: "edit", model: "doubao-seedream-5.5", count: 1, width: 4000, height: 3000 }), { credits: 2.7 });
        equal((await api.saveSettings({ theme: "dark", folder: "/etc" })).theme, "dark");
        if ((await api.settings()).folder === "/etc") throw new Error("不该能直接改保存位置");
    });
    console.log(failed ? `${failed} 项没通过` : "全部通过");
    return failed;
})();
