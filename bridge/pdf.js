import * as pdfjs from "/vendor/legacy/build/pdf.min.mjs";
import { PDFDocument } from "/vendor/pdf-lib.js";
import { limitSize, makeCanvas, toBlob } from "/bridge/engine.js";

pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/legacy/build/pdf.worker.min.mjs";
const DPI = 200;

export async function renderPdf(bytes, onPage) {
    // pdf.js 会拿走传入的内存，所以给它一份拷贝。
    const document = await pdfjs.getDocument({
        data: bytes.slice(),
        cMapUrl: "/vendor/cmaps/",
        cMapPacked: true,
        standardFontDataUrl: "/vendor/standard_fonts/",
        wasmUrl: "/vendor/wasm/",
    }).promise.catch((error) => {
        throw error.name === "PasswordException"
            ? Object.assign(new Error("这份 PDF 有密码，请先解除密码再打开"), { code: "encrypted_pdf" })
            : Object.assign(new Error("这份 PDF 打不开，文件可能已损坏"), { code: "unsupported_file" });
    });
    try {
        for (let index = 1; index <= document.numPages; index++) {
            const page = await document.getPage(index);
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(DPI / 72, 5000 / Math.max(base.width, base.height));
            const viewport = page.getViewport({ scale });
            const canvas = makeCanvas(viewport.width, viewport.height);
            await page.render({ canvas, viewport, intent: "print", background: "#ffffff" }).promise;
            await onPage(canvas, { sourcePage: index - 1, pointWidth: base.width, pointHeight: base.height }, document.numPages);
            page.cleanup();
        }
    } finally {
        await document.loadingTask.destroy();
    }
}

/** 没改过的页直接从原文件复制，保持原来的清晰度；改过的页换成图片。 */
export async function buildPdf(pages, { sourceBytes, quality = 90, scale = 1, onPage }) {
    const output = await PDFDocument.create();
    const source = sourceBytes && (await PDFDocument.load(sourceBytes).catch(() => null));
    for (const [index, page] of pages.entries()) {
        if (source && page.sourcePage !== undefined && !page.edited) {
            const [copied] = await output.copyPages(source, [page.sourcePage]);
            output.addPage(copied);
        } else {
            const canvas = await page.canvas();
            const sized = scale < 1 ? limitSize(canvas, Math.max(canvas.width, canvas.height) * scale) : canvas;
            const flat = makeCanvas(sized.width, sized.height);
            const ctx = flat.getContext("2d");
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, flat.width, flat.height);
            ctx.drawImage(sized, 0, 0);
            const image = await output.embedJpg(await (await toBlob(flat, "image/jpeg", quality / 100)).arrayBuffer());
            const width = page.pointWidth || (canvas.width * 72) / DPI;
            // 裁剪过的页按新的比例算高度。
            const height = (width * canvas.height) / canvas.width;
            output.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
        }
        onPage?.(index + 1, pages.length);
    }
    return output.save();
}
