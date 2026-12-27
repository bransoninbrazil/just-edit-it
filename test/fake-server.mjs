import { createServer } from "node:http";
import { deflateSync } from "node:zlib";

/** 模拟 CreaDuck：登录、账号、价格和改图。改图返回一张纯绿色 PNG。 */
function png(width, height, transparent) {
    const table = Array.from({ length: 256 }, (_, n) => {
        for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
        return n >>> 0;
    });
    const crc = (data) => {
        let c = 0xffffffff;
        for (const byte of data) c = table[(c ^ byte) & 255] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type, data) => {
        const body = Buffer.concat([Buffer.from(type), data]);
        const out = Buffer.alloc(body.length + 8);
        out.writeUInt32BE(data.length);
        body.copy(out, 4);
        out.writeUInt32BE(crc(body), body.length + 4);
        return out;
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(width);
    head.writeUInt32BE(height, 4);
    head.set([8, 6, 0, 0, 0], 8);
    const row = Buffer.alloc(1 + width * 4);
    for (let x = 0; x < width; x++) row.set([0, 200, 0, transparent && x < width / 2 ? 0 : 255], 1 + x * 4);
    const data = deflateSync(Buffer.concat(Array(height).fill(row)));
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", data), chunk("IEND", Buffer.alloc(0))]);
}

export async function startFake() {
    const state = { keys: { hubA: "a@x", hubB: "b@x" }, issued: 0, polls: 0, revoked: [], images: [] };
    const issue = (email) => {
        const key = `app${++state.issued}`;
        state.keys[key] = email;
        return { status: "ok", api_key: key, email };
    };
    const server = createServer(async (request, response) => {
        const chunks = [];
        for await (const part of request) chunks.push(part);
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
        const key = (request.headers.authorization || "").slice(7);
        const send = (status, data) => {
            response.writeHead(status, { "content-type": "application/json" });
            response.end(JSON.stringify(data));
        };
        const path = request.url;
        if (path === "/api/prices") {
            const tiers = [{ max_pixels: 2610000, output: 1.95 }, { max_pixels: 4630000, output: 3.45 }];
            return send(200, [{ model: "doubao-seedream-5.5", name: "Seedream 5.5", input_miss: 0.75, output: 3.45, output_tiers: tiers }, { model: "doubao-seedream-5.0-flash", name: "Seedream 5.0 Flash", input_miss: 0, output: 1.8, output_tiers: [] }, { model: "chat-only", name: "聊天", output: 1 }]);
        }
        if (path === "/device/start") {
            state.polls = 0;
            return send(200, { device_code: "d", user_code: "ABCD-2345", verify_url: "https://example.test", expires_in: 600, interval: 1 });
        }
        if (path === "/device/poll") return send(200, ++state.polls < 3 ? { status: "pending" } : issue("c@x"));
        if (!state.keys[key]) return send(401, { error: { message: "API Key 无效", code: "invalid_api_key" } });
        if (path === "/v1/account") return send(200, { email: state.keys[key], available: state.credits ?? 50, credits_per_cny: 10, low_balance: false });
        if (path.startsWith("/v1/models")) return send(200, { data: [] });
        if (path === "/v1/account/app-key") return key.startsWith("hub") ? send(200, issue(state.keys[key])) : send(403, {});
        if (path === "/v1/account/revoke") {
            state.revoked.push(key);
            delete state.keys[key];
            return send(200, { ok: true });
        }
        if (path === "/v1/images/generations" && !state.down) {
            const { image, ...rest } = body;
            state.images.push({ ...rest, key, inputs: [image].flat().filter(Boolean).length });
            await new Promise((resolve) => setTimeout(resolve, body.prompt.includes("慢慢来") ? 3000 : 0));
            if (body.model === state.closed) return send(404, { error: { code: "ModelNotOpen", message: `Your account 1 has not activated the model ${body.model}. Please activate the model service in the Ark Console. Request id: 02` } });
            if (body.prompt.includes("没钱")) return send(402, { error: { message: "余额不足，请先充值" } });
            const [width, height] = body.size.split("x").map(Number);
            return send(200, { data: [{ b64_json: png(width, height, body.background === "transparent").toString("base64") }] });
        }
        send(404, {});
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
