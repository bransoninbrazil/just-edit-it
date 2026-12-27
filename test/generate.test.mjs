import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { generate, outputSize } from "../main/generate.mjs";
import { startFake } from "./fake-server.mjs";

const { CreaDuckKit } = createRequire(import.meta.url)("../lib/cdk/creaduck-kit.js");
const image = { bytes: Buffer.from("x"), type: "image/png" };
const base = { model: "doubao-seedream-5.5", prompt: "改成红色", images: [image], width: 1200, height: 900 };

async function setup(t, key = "app") {
    const fake = await startFake();
    fake.state.keys.app = "a@x";
    t.after(() => fake.close());
    const kit = new CreaDuckKit({ client: "t", scene: "t", base: `${fake.url}/v1` });
    kit.setKey(key);
    return { fake, kit };
}

test("输出尺寸：保持比例，落在模型允许的范围和最便宜的一档", () => {
    for (const [width, height] of [[1200, 900], [6000, 4000], [100, 80], [9000, 300], [300, 9000], [1, 1]]) {
        const [w, h] = outputSize(width, height).split("x").map(Number);
        assert.ok(w * h >= 921600 && w * h <= 2610000, `${width}x${height} → ${w}x${h}`);
        const ratio = Math.min(16, Math.max(1 / 16, width / height));
        assert.ok(Math.abs(w / h / ratio - 1) < 0.01, `${width}x${height} → ${w}x${h}`);
    }
});

test("请求内容和返回的图片", async (t) => {
    const { fake, kit } = await setup(t);
    const [result] = await generate(kit, { ...base, images: [image, image] });
    assert.equal(result.type, "image/png");
    assert.deepEqual(fake.state.images[0], { model: base.model, prompt: base.prompt, size: "1200x900", response_format: "b64_json", watermark: false, output_format: "png", key: "app", inputs: 2 });
});

test("抠图要透明背景；不支持的模型不发请求", async (t) => {
    const { fake, kit } = await setup(t);
    await generate(kit, { ...base, prompt: "帮我抠图", count: 2 });
    assert.deepEqual(fake.state.images.map((item) => item.background), ["transparent", "transparent"]);
    await assert.rejects(generate(kit, { ...base, model: "doubao-seedream-5.0-flash", transparent: true }), /不支持透明/);
    assert.equal(fake.state.images.length, 2);
});

test("错误分类和取消", async (t) => {
    const { fake, kit } = await setup(t);
    await assert.rejects(generate(kit, { ...base, prompt: "没钱" }), { code: "insufficient_balance" });
    fake.state.closed = base.model;
    await assert.rejects(generate(kit, base), { code: "model_unavailable" });
    fake.state.closed = null;
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    await assert.rejects(generate(kit, { ...base, prompt: "慢慢来" }, controller.signal), { code: "cancelled" });
    const realFetch = kit._fetch;
    kit._fetch = () => Promise.resolve(Response.json({ error: { code: "ModelNotOpen", message: "x" } }, { status: 404 }));
    await assert.rejects(generate(kit, base), { code: "model_unavailable" }, "只有代码、没有熟悉的文字也能认出来");
    kit._fetch = realFetch;
    const original = kit.generateImage;
    kit.generateImage = (request) => original.call(kit, { ...request, timeout: 100 });
    await assert.rejects(generate(kit, { ...base, prompt: "慢慢来" }), { code: "offline", message: /太久没有回应/ });
    kit.generateImage = original;
    kit.setKey("bad");
    await assert.rejects(generate(kit, base), { code: "unauthorized" });
    kit.setKey("app");
    kit.base = "http://127.0.0.1:1/v1";
    await assert.rejects(generate(kit, base), { code: "offline" });
});
