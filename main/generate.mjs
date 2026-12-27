import { AppError, kitError } from "./errors.mjs";

/** 软件会用的图片模型。实际显示哪些，以中转站当时的列表为准，见 pricing.mjs。 */
export const IMAGE_MODELS = ["doubao-seedream-5.5", "doubao-seedream-5.0-flash", "doubao-seedream-5.0-pro"];
export const supportsTransparent = (model) => model.includes("seedream-5.5");

/** 模型最少要 92 万像素；最多用 260 万，落在最便宜的一档。 */
export const MIN_PIXELS = 921600;
export const MAX_PIXELS = 2600000;
const TIMEOUT = 330000;

/** 按原图比例算输出尺寸。 */
export function outputSize(width, height) {
    const pixels = Math.min(MAX_PIXELS, Math.max(MIN_PIXELS, width * height));
    const ratio = Math.min(16, Math.max(1 / 16, width / height));
    const w = Math.ceil(Math.sqrt(pixels * ratio));
    return `${w}x${Math.ceil(pixels / w)}`;
}

const wantsCutout = (prompt) => /抠图|抠出|去背景|去掉背景|透明底|透明背景/.test(prompt) && !/不要透明|不用抠|别抠/.test(prompt);

async function toImage({ b64, url }, signal) {
    const bytes = b64 ? Buffer.from(b64.replace(/^data:[^,]*,/, ""), "base64") : Buffer.from(await (await fetch(url, { signal })).arrayBuffer());
    return { bytes, type: bytes[0] === 0xff ? "image/jpeg" : "image/png" };
}

/**
 * 改图。images 是 [{bytes, type}]，第一张是要改的图；width、height 是它的尺寸。
 * 每次请求只出一张，要几张就发几次；有一部分成功就返回成功的，不浪费已经付费的图。
 */
export async function generate(kit, { model, prompt, images, width, height, count = 1, transparent }, signal) {
    const cutout = transparent || wantsCutout(prompt);
    if (cutout && !supportsTransparent(model)) {
        throw new AppError("failed", "这个模型不支持透明背景，请换一个模型");
    }
    const request = {
        model,
        prompt,
        image: images.map(({ bytes, type }) => `data:${type};base64,${bytes.toString("base64")}`),
        size: outputSize(width, height),
        responseFormat: "b64_json",
        extra: { watermark: false, output_format: "png", ...(cutout && { background: "transparent" }) },
        timeout: TIMEOUT,
        signal,
    };
    const results = await Promise.allSettled(
        Array.from({ length: count }, async () => {
            const { images: [image] } = await kit.generateImage(request);
            if (!image) {
                throw new AppError("failed", "AI 没有返回图片，请换个说法再试");
            }
            return toImage(image, signal);
        }),
    );
    if (signal?.aborted) {
        throw new AppError("cancelled", "已取消");
    }
    const done = results.filter((result) => result.status === "fulfilled").map((result) => result.value);
    if (!done.length) {
        throw kitError(results[0].reason);
    }
    return done;
}
