// 图片处理：输入和输出都是画布，坐标都是原图像素。
export function makeCanvas(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    return canvas;
}

const context = (canvas) => canvas.getContext("2d", { willReadFrequently: true });
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function copy(source) {
    const canvas = makeCanvas(source.width, source.height);
    context(canvas).drawImage(source, 0, 0);
    return canvas;
}

export async function loadCanvas(source) {
    const blob = source instanceof Blob ? source : await fetch(source).then((response) => {
        if (!response.ok) {
            throw new Error("图片读取失败");
        }
        return response.blob();
    });
    const bitmap = await createImageBitmap(blob);
    const canvas = makeCanvas(bitmap.width, bitmap.height);
    context(canvas).drawImage(bitmap, 0, 0);
    bitmap.close();
    return canvas;
}

export function toBlob(canvas, type = "image/png", quality) {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("图片太大，无法保存"))), type, quality);
    });
}

/** 选区转成与原图同尺寸的蒙版画布：白色不透明处为选中。 */
export async function regionMask(region, width, height) {
    const mask = makeCanvas(width, height);
    const ctx = context(mask);
    if (!region) {
        ctx.fillRect(0, 0, width, height);
    } else if (region.type === "rect") {
        ctx.fillRect(region.x, region.y, region.width, region.height);
    } else {
        ctx.drawImage(await loadCanvas(region.dataUrl), 0, 0, width, height);
        const image = ctx.getImageData(0, 0, width, height);
        const { data } = image;
        // 笔刷蒙版可能是“黑底白笔”，也可能是“透明底加笔迹”，两种都接受。
        let opaque = true;
        for (let i = 3; i < data.length && opaque; i += 4) {
            opaque = data[i] > 250;
        }
        for (let i = 0; i < data.length; i += 4) {
            data[i + 3] = opaque ? Math.max(data[i], data[i + 1], data[i + 2]) : data[i + 3];
        }
        ctx.putImageData(image, 0, 0);
    }
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    return mask;
}

export function maskBounds(mask) {
    const { width, height } = mask;
    const { data } = context(mask).getImageData(0, 0, width, height);
    let left = width;
    let top = height;
    let right = -1;
    let bottom = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (data[(y * width + x) * 4 + 3] > 8) {
                left = Math.min(left, x);
                right = Math.max(right, x);
                top = Math.min(top, y);
                bottom = Math.max(bottom, y);
            }
        }
    }
    return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** 把 layer 按蒙版盖到 base 上。 */
function composite(base, layer, mask) {
    const cut = copy(layer);
    const ctx = context(cut);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(mask, 0, 0);
    // 先在底图上挖掉同样的范围，半透明图片才不会叠出两层。
    const result = copy(base);
    const out = context(result);
    out.globalCompositeOperation = "destination-out";
    out.drawImage(mask, 0, 0);
    out.globalCompositeOperation = "lighter";
    out.drawImage(cut, 0, 0);
    return result;
}

async function blur(source, { mode, strength = 50, region }) {
    const { width, height } = source;
    const amount = clamp(strength, 1, 100) / 100;
    const size = Math.max(2, Math.round(amount * Math.max(width, height) * 0.04));
    let layer;
    if (mode === "mosaic") {
        const small = makeCanvas(Math.ceil(width / size), Math.ceil(height / size));
        const smallCtx = context(small);
        smallCtx.imageSmoothingQuality = "high";
        smallCtx.drawImage(source, 0, 0, small.width, small.height);
        layer = makeCanvas(width, height);
        const ctx = context(layer);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(small, 0, 0, small.width * size, small.height * size);
    } else {
        // 四周先补边再模糊，否则图片边缘会变透明。
        const radius = size / 2;
        const pad = Math.ceil(radius * 3);
        const padded = makeCanvas(width + pad * 2, height + pad * 2);
        const ctx = context(padded);
        ctx.drawImage(source, 0, 0, padded.width, padded.height);
        ctx.drawImage(source, 0, 0, width, 1, pad, 0, width, pad);
        ctx.drawImage(source, 0, height - 1, width, 1, pad, pad + height, width, pad);
        ctx.drawImage(source, 0, 0, 1, height, 0, pad, pad, height);
        ctx.drawImage(source, width - 1, 0, 1, height, pad + width, pad, pad, height);
        ctx.drawImage(source, pad, pad);
        layer = makeCanvas(width, height);
        const out = context(layer);
        out.filter = `blur(${radius}px)`;
        out.drawImage(padded, -pad, -pad);
    }
    return composite(source, layer, await regionMask(region, width, height));
}

/** 单应矩阵：把 from 的四个角映射到 to 的四个角。角的顺序为左上、右上、右下、左下。 */
export function homography(from, to) {
    const rows = [];
    for (let i = 0; i < 4; i++) {
        const { x, y } = from[i];
        const { x: u, y: v } = to[i];
        rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (let column = 0; column < 8; column++) {
        let pivot = column;
        for (let row = column + 1; row < 8; row++) {
            if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) {
                pivot = row;
            }
        }
        [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
        if (Math.abs(rows[column][column]) < 1e-10) {
            throw new Error("四个角的位置不对，请重新拖动");
        }
        for (let row = 0; row < 8; row++) {
            if (row !== column) {
                const factor = rows[row][column] / rows[column][column];
                for (let k = column; k < 9; k++) {
                    rows[row][k] -= factor * rows[column][k];
                }
            }
        }
    }
    return [...rows.map((row, index) => row[8] / row[index]), 1];
}

/** 对输出的每个像素，用 matrix 找到源图位置并双线性取样。 */
function warp(source, matrix, width, height, offsetX = 0, offsetY = 0) {
    const input = context(source).getImageData(0, 0, source.width, source.height).data;
    const output = new ImageData(width, height);
    const { data } = output;
    const [a, b, c, d, e, f, g, h] = matrix;
    const stride = source.width * 4;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const px = x + offsetX + 0.5;
            const py = y + offsetY + 0.5;
            const w = g * px + h * py + 1;
            const sx = (a * px + b * py + c) / w - 0.5;
            const sy = (d * px + e * py + f) / w - 0.5;
            if (!(sx > -1 && sy > -1 && sx < source.width && sy < source.height)) {
                continue;
            }
            const x0 = Math.floor(sx);
            const y0 = Math.floor(sy);
            let red = 0;
            let green = 0;
            let blue = 0;
            let alpha = 0;
            for (let k = 0; k < 4; k++) {
                const ix = x0 + (k & 1);
                const iy = y0 + (k >> 1);
                if (ix < 0 || iy < 0 || ix >= source.width || iy >= source.height) {
                    continue;
                }
                const weight = (k & 1 ? sx - x0 : 1 - sx + x0) * (k >> 1 ? sy - y0 : 1 - sy + y0);
                const at = iy * stride + ix * 4;
                const part = weight * input[at + 3];
                red += input[at] * part;
                green += input[at + 1] * part;
                blue += input[at + 2] * part;
                alpha += part;
            }
            if (alpha > 0) {
                const at = (y * width + x) * 4;
                data[at] = red / alpha;
                data[at + 1] = green / alpha;
                data[at + 2] = blue / alpha;
                data[at + 3] = alpha;
            }
        }
    }
    const canvas = makeCanvas(width, height);
    context(canvas).putImageData(output, 0, 0);
    return canvas;
}

const rectCorners = (width, height) => [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
];

function wrapText(ctx, text, width) {
    const lines = [];
    for (const paragraph of String(text).split("\n")) {
        let line = "";
        // 西文按单词断行，中文按字断行。
        for (const token of paragraph.match(/[\p{Script=Han}\u3000-\u303f\uff00-\uffef]|\s+|[^\s\p{Script=Han}\u3000-\u303f\uff00-\uffef]+/gu) || []) {
            if (line && ctx.measureText(line + token.trimEnd()).width > width + 0.5) {
                lines.push(line.trimEnd());
                line = token.trimStart();
            } else {
                line += token;
            }
        }
        lines.push(line.trimEnd());
    }
    return lines;
}

const fontOf = ({ font, size, weight = 400 }) => `${weight} ${size}px "${String(font || "PingFang SC").replaceAll('"', "")}", "PingFang SC", sans-serif`;

/** 单行排字，和画布上的预览一致：在框里上下居中，太长就压窄。 */
function drawFitted(source, operation) {
    const { text, x, y, width, height, rotation = 0, skew = 0, color = "#000", letterSpacing = 0, align = "left" } = operation;
    const result = copy(source);
    const ctx = context(result);
    ctx.font = fontOf(operation);
    ctx.letterSpacing = `${letterSpacing}px`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.translate(x + width / 2, y + height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.transform(1, 0, Math.tan((skew * Math.PI) / 180), 1, 0, 0);
    ctx.translate(align === "left" ? -width / 2 : align === "right" ? width / 2 : 0, 0);
    const metrics = ctx.measureText(text);
    ctx.scale(Math.min(1, width / metrics.width), 1);
    ctx.fillText(text, 0, (metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2);
    return result;
}

function drawText(source, operation) {
    const { text, x, y, width, height, rotation = 0, corners, size, color = "#000", letterSpacing = 0, lineHeight = 1.3, align = "left" } = operation;
    if (operation.fit) {
        return drawFitted(source, operation);
    }
    const box = makeCanvas(width, height);
    const ctx = context(box);
    ctx.font = fontOf(operation);
    ctx.letterSpacing = `${letterSpacing}px`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = "alphabetic";
    const step = size * lineHeight;
    const anchor = align === "center" ? width / 2 : align === "right" ? width : 0;
    wrapText(ctx, text, width).forEach((line, index) => {
        const metrics = ctx.measureText(line);
        const ascent = metrics.fontBoundingBoxAscent;
        const descent = metrics.fontBoundingBoxDescent;
        ctx.fillText(line, anchor, index * step + (step - ascent - descent) / 2 + ascent);
    });
    const result = copy(source);
    const out = context(result);
    if (corners) {
        const left = Math.floor(Math.min(...corners.map((point) => point.x)));
        const top = Math.floor(Math.min(...corners.map((point) => point.y)));
        const right = Math.ceil(Math.max(...corners.map((point) => point.x)));
        const bottom = Math.ceil(Math.max(...corners.map((point) => point.y)));
        out.drawImage(warp(box, homography(corners, rectCorners(box.width, box.height)), right - left, bottom - top, left, top), left, top);
    } else {
        out.translate(x + width / 2, y + height / 2);
        out.rotate((rotation * Math.PI) / 180);
        out.drawImage(box, -width / 2, -height / 2);
    }
    return result;
}

/** 盖掉原来的内容。auto 从四周边缘取色平滑过渡，适合纸张、纯色招牌。 */
async function cover(source, { region, fill = "auto" }) {
    const { width, height } = source;
    const mask = await regionMask(region, width, height);
    const bounds = maskBounds(mask);
    if (!bounds) {
        return copy(source);
    }
    const layer = makeCanvas(width, height);
    const ctx = context(layer);
    if (fill !== "auto") {
        ctx.fillStyle = fill;
        ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
        return composite(source, layer, mask);
    }
    const input = context(source).getImageData(0, 0, width, height).data;
    // 每个边缘点取外侧一小块的中位数，避开零星的笔画和噪点。
    const sample = (cx, cy) => {
        const values = [[], [], []];
        for (let dy = -3; dy <= 3; dy++) {
            for (let dx = -3; dx <= 3; dx++) {
                const at = (clamp(cy + dy, 0, height - 1) * width + clamp(cx + dx, 0, width - 1)) * 4;
                for (let k = 0; k < 3; k++) {
                    values[k].push(input[at + k]);
                }
            }
        }
        return values.map((list) => list.sort((p, q) => p - q)[24]);
    };
    const gap = 5;
    const edge = (length, point) => Array.from({ length }, (_, index) => sample(...point(index)));
    const has = {
        top: bounds.y - gap >= 0,
        bottom: bounds.y + bounds.height + gap <= height,
        left: bounds.x - gap >= 0,
        right: bounds.x + bounds.width + gap <= width,
    };
    const top = has.top && edge(bounds.width, (i) => [bounds.x + i, bounds.y - gap]);
    const bottom = has.bottom && edge(bounds.width, (i) => [bounds.x + i, bounds.y + bounds.height + gap - 1]);
    const left = has.left && edge(bounds.height, (i) => [bounds.x - gap, bounds.y + i]);
    const right = has.right && edge(bounds.height, (i) => [bounds.x + bounds.width + gap - 1, bounds.y + i]);
    const output = new ImageData(bounds.width, bounds.height);
    for (let y = 0; y < bounds.height; y++) {
        for (let x = 0; x < bounds.width; x++) {
            const parts = [
                [top && top[x], y + 1],
                [bottom && bottom[x], bounds.height - y],
                [left && left[y], x + 1],
                [right && right[y], bounds.width - x],
            ].filter(([color]) => color);
            const at = (y * bounds.width + x) * 4;
            let total = 0;
            const sum = [0, 0, 0];
            for (const [color, distance] of parts) {
                const weight = 1 / distance;
                total += weight;
                color.forEach((value, k) => {
                    sum[k] += value * weight;
                });
            }
            sum.forEach((value, k) => {
                output.data[at + k] = total ? value / total : 255;
            });
            output.data[at + 3] = 255;
        }
    }
    ctx.putImageData(output, bounds.x, bounds.y);
    return composite(source, layer, mask);
}

const LIGHTS = {
    warm: { color: "#ffb45e", shade: 0.12 },
    cool: { color: "#8fc4ff", shade: 0.12 },
    neon: { color: "#ff3fc8", shade: 0.35 },
    night: { color: "#ffd38a", shade: 0.62 },
};

function light(source, { preset = "warm", x, y, radius, intensity = 50, color }) {
    const { width, height } = source;
    const style = LIGHTS[preset] || LIGHTS.warm;
    const amount = clamp(intensity, 0, 100) / 100;
    const glow = color || style.color;
    const gradient = (ctx, inner, outer) => {
        const paint = ctx.createRadialGradient(x, y, 0, x, y, Math.max(1, radius));
        paint.addColorStop(0, inner);
        paint.addColorStop(1, outer);
        ctx.fillStyle = paint;
        ctx.fillRect(0, 0, width, height);
    };
    const layer = copy(source);
    const ctx = context(layer);
    // 先压暗光照不到的地方，再叠上带颜色的光。
    ctx.globalCompositeOperation = "multiply";
    const dark = Math.round(255 * (1 - style.shade * amount));
    const tint = preset === "night" ? Math.min(255, Math.round(dark * 1.18)) : dark;
    gradient(ctx, "#ffffff", `rgb(${dark}, ${dark}, ${tint})`);
    ctx.globalCompositeOperation = "soft-light";
    ctx.globalAlpha = amount;
    gradient(ctx, glow, `${glow}00`);
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = amount * 0.45;
    gradient(ctx, glow, `${glow}00`);
    // 透明底图片保持原来的透明范围。
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(source, 0, 0);
    return layer;
}

function crop(source, { x, y, width, height, rotation = 0, corners }) {
    if (corners) {
        const length = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
        const outWidth = Math.round(Math.max(length(corners[0], corners[1]), length(corners[3], corners[2])));
        const outHeight = Math.round(Math.max(length(corners[0], corners[3]), length(corners[1], corners[2])));
        return warp(source, homography(rectCorners(outWidth, outHeight), corners), outWidth, outHeight);
    }
    const result = makeCanvas(width, height);
    const ctx = context(result);
    ctx.imageSmoothingQuality = "high";
    // rotation 是裁剪框相对图片的角度，所以图片反向转。
    ctx.translate(result.width / 2, result.height / 2);
    ctx.rotate((-rotation * Math.PI) / 180);
    ctx.drawImage(source, -(x + width / 2), -(y + height / 2));
    return result;
}

function adjust(source, operation) {
    const value = (name) => clamp(operation[name] || 0, -100, 100) / 100;
    const brightness = value("brightness");
    const contrast = value("contrast");
    const highlights = value("highlights");
    const shadows = value("shadows");
    const temperature = value("temperature");
    const saturation = value("saturation");
    const sharpness = value("sharpness");
    const { width, height } = source;
    const result = copy(source);
    const ctx = context(result);
    const image = ctx.getImageData(0, 0, width, height);
    const { data } = image;
    const slope = contrast >= 0 ? 1 + contrast * 1.2 : 1 + contrast * 0.7;
    for (let i = 0; i < data.length; i += 4) {
        let r = data[i] / 255;
        let g = data[i + 1] / 255;
        let b = data[i + 2] / 255;
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const lift = brightness * 0.35 + shadows * 0.35 * (1 - luma) ** 2 + highlights * 0.35 * luma ** 2;
        r = (r + lift + temperature * 0.1 - 0.5) * slope + 0.5;
        g = (g + lift - 0.5) * slope + 0.5;
        b = (b + lift - temperature * 0.1 - 0.5) * slope + 0.5;
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        data[i] = (gray + (r - gray) * (1 + saturation)) * 255;
        data[i + 1] = (gray + (g - gray) * (1 + saturation)) * 255;
        data[i + 2] = (gray + (b - gray) * (1 + saturation)) * 255;
    }
    ctx.putImageData(image, 0, 0);
    if (!sharpness) {
        return result;
    }
    const soft = makeCanvas(width, height);
    const softCtx = context(soft);
    softCtx.filter = `blur(${sharpness > 0 ? 1.2 : 1.6}px)`;
    softCtx.drawImage(result, 0, 0);
    const low = softCtx.getImageData(0, 0, width, height).data;
    for (let i = 0; i < data.length; i += 4) {
        // 边缘处模糊会带进透明像素，按透明度还原后再比较。
        if (low[i + 3] < 250) {
            continue;
        }
        for (let k = 0; k < 3; k++) {
            data[i + k] += (data[i + k] - low[i + k]) * (sharpness > 0 ? sharpness * 1.5 : sharpness);
        }
    }
    ctx.putImageData(image, 0, 0);
    return result;
}

async function erase(source, { region }) {
    const result = copy(source);
    const ctx = context(result);
    ctx.globalCompositeOperation = "destination-out";
    ctx.drawImage(await regionMask(region, source.width, source.height), 0, 0);
    return result;
}

async function restore(source, { region }, reference) {
    const layer = makeCanvas(source.width, source.height);
    context(layer).drawImage(reference, 0, 0, source.width, source.height);
    return composite(source, layer, await regionMask(region, source.width, source.height));
}

const OPERATIONS = { blur, text: drawText, cover, light, crop, adjust, erase, restore };
export const LABELS = { blur: "高斯模糊", text: "直接排字", cover: "盖掉", light: "光效", crop: "裁剪", adjust: "调整", erase: "擦除边缘", restore: "补回边缘" };

/** reference 是抠图前的图，只有 restore 会用到。 */
export async function applyOperations(source, operations, reference = source) {
    let canvas = source;
    for (const operation of operations) {
        const run = OPERATIONS[operation.type];
        if (!run) {
            throw new Error(`不支持的操作：${operation.type}`);
        }
        canvas = await run(canvas, operation, reference);
    }
    return canvas;
}

const MAX_SIDE = 4096;

export function limitSize(canvas, side = MAX_SIDE) {
    const scale = Math.min(1, side / Math.max(canvas.width, canvas.height));
    if (scale === 1) {
        return canvas;
    }
    const small = makeCanvas(canvas.width * scale, canvas.height * scale);
    const ctx = context(small);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, small.width, small.height);
    return small;
}

/**
 * 局部改图：只把选区附近裁出来交给 AI，再贴回原图。
 * 选区以外的像素完全不变，大照片也不会被整体缩小。
 */
export async function prepareRegion(source, region) {
    const { width, height } = source;
    const mask = await regionMask(region, width, height);
    const bounds = maskBounds(mask);
    if (!bounds) {
        throw new Error("请先选中要修改的地方");
    }
    const margin = Math.round(Math.max(64, Math.max(bounds.width, bounds.height) * 0.35));
    const x = Math.max(0, bounds.x - margin);
    const y = Math.max(0, bounds.y - margin);
    const box = {
        x,
        y,
        width: Math.min(width, bounds.x + bounds.width + margin) - x,
        height: Math.min(height, bounds.y + bounds.height + margin) - y,
    };
    const input = makeCanvas(box.width, box.height);
    context(input).drawImage(source, -box.x, -box.y);
    // 第二张图用蓝色标出选区，告诉 AI 改哪里。
    const guide = copy(input);
    const tint = makeCanvas(box.width, box.height);
    const tintCtx = context(tint);
    tintCtx.drawImage(mask, -box.x, -box.y);
    tintCtx.globalCompositeOperation = "source-in";
    tintCtx.fillStyle = "#2563eb";
    tintCtx.fillRect(0, 0, box.width, box.height);
    const guideCtx = context(guide);
    guideCtx.globalAlpha = 0.45;
    guideCtx.drawImage(tint, 0, 0);
    return { mask, box, input: limitSize(input), guide: limitSize(guide, 1536) };
}

export function mergeRegion(source, { mask, box }, output) {
    const { width, height } = source;
    const layer = copy(source);
    const ctx = context(layer);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(output, box.x, box.y, box.width, box.height);
    // 选区向外扩一点再羽化，接缝不明显；羽化不会超出交给 AI 的范围。
    const feather = clamp(Math.round(Math.max(box.width, box.height) * 0.012), 2, 24);
    const soft = makeCanvas(width, height);
    const softCtx = context(soft);
    softCtx.beginPath();
    softCtx.rect(box.x, box.y, box.width, box.height);
    softCtx.clip();
    softCtx.filter = `blur(${feather}px)`;
    softCtx.drawImage(mask, 0, 0);
    softCtx.filter = "none";
    softCtx.drawImage(mask, 0, 0);
    return composite(source, layer, soft);
}

/** 识别出的一行字：取最深（或最浅）的那部分像素当文字颜色。 */
/** 一行字实际笔画的范围，比识别框更准。底色取中位数，明显不同的算笔画。 */
export function inkBox(source, { x, y, width, height }) {
    const left = clamp(Math.floor(x), 0, source.width - 1);
    const top = clamp(Math.floor(y), 0, source.height - 1);
    const right = clamp(Math.ceil(x + width), left + 1, source.width);
    const bottom = clamp(Math.ceil(y + height), top + 1, source.height);
    const box = makeCanvas(right - left, bottom - top);
    context(box).drawImage(source, -left, -top);
    const { data } = context(box).getImageData(0, 0, box.width, box.height);
    const luma = Float32Array.from({ length: data.length / 4 }, (_, i) => 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
    const paper = Float32Array.from(luma).sort()[luma.length >> 1];
    const strongest = luma.reduce((most, value) => Math.max(most, Math.abs(value - paper)), 0);
    if (strongest < 24) {
        return null;
    }
    // 一行或一列至少两个点才算，忽略扫描噪点。
    const rows = new Uint32Array(box.height);
    const columns = new Uint32Array(box.width);
    luma.forEach((value, i) => {
        if (Math.abs(value - paper) > strongest * 0.45) {
            rows[Math.floor(i / box.width)]++;
            columns[i % box.width]++;
        }
    });
    const first = (list) => list.findIndex((count) => count > 1);
    const last = (list) => list.findLastIndex((count) => count > 1);
    if (first(rows) < 0 || first(columns) < 0) {
        return null;
    }
    return { x: left + first(columns), y: top + first(rows), width: last(columns) - first(columns) + 1, height: last(rows) - first(rows) + 1 };
}

/** 按笔画大小反推字号和字间距，换上的字和原来一样大。 */
export function measureLine(text, ink, style) {
    const ctx = context(makeCanvas(1, 1));
    ctx.font = fontOf({ ...style, size: 100 });
    const metrics = ctx.measureText(text);
    const size = Math.max(4, Math.round((ink.height / (metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent)) * 100));
    const natural = ((metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight) * size) / 100;
    const gaps = [...text].length - 1;
    return { size, letterSpacing: gaps > 0 ? Math.round(clamp((ink.width - natural) / gaps, -10, Math.min(100, size * 0.5))) : 0 };
}

export function textColor(source, { x, y, width, height }) {
    const box = makeCanvas(width, height);
    context(box).drawImage(source, -x, -y);
    const { data } = context(box).getImageData(0, 0, box.width, box.height);
    const pixels = [];
    for (let i = 0; i < data.length; i += 4) {
        pixels.push([data[i], data[i + 1], data[i + 2], 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]]);
    }
    pixels.sort((p, q) => p[3] - q[3]);
    const middle = pixels[pixels.length >> 1][3];
    const count = Math.max(1, Math.round(pixels.length * 0.05));
    const darkGap = middle - pixels[count - 1][3];
    const lightGap = pixels[pixels.length - count][3] - middle;
    const group = darkGap >= lightGap ? pixels.slice(0, count) : pixels.slice(-count);
    const mean = [0, 1, 2].map((k) => Math.round(group.reduce((sum, pixel) => sum + pixel[k], 0) / group.length));
    return "#" + mean.map((value) => value.toString(16).padStart(2, "0")).join("");
}
