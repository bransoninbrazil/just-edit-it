// 打包成 Mac 软件和 dmg 安装包。用法：node build.mjs [--install]
// JEI_PRIVATE：逗号分隔的字词（姓名、账号等），成品里出现任何一个就停。
import { packager } from "@electron/packager";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, hostname } from "node:os";
import { basename, join, relative } from "node:path";

const root = import.meta.dirname;
const mac = process.platform === "darwin";
const run = (command, ...args) => execFileSync(command, args, { cwd: root, stdio: "inherit" });
// 软件带的 CDK 版本写进 Info.plist，CREADUCK-API 靠它识别。
const cdkVersion = (file) => readFileSync(join(root, "lib/cdk", file), "utf8").match(/const VERSION = '(.+?)'/)[1];
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));

// 0. 出厂检查，不通过就停。
const require = createRequire(import.meta.url);
const charter = JSON.parse(readFileSync(join(root, "charter.json"), "utf8"));
const charterSha256 = require("./lib/cdk/charter.js").fingerprint(charter);
run(process.execPath, "lib/cdk/charter.js", "check", "charter.json", ".", "--legal", "legal", "--cdk", "lib/cdk/creaduck-ai.js");
if (charter.app.version !== version || require("./package.json").charterSha256 !== charterSha256) {
    throw new Error(`charter.json 的版本或 package.json 的 charterSha256 没更新，应为 ${version}、${charterSha256}`);
}

// 1. 开源许可：收集随软件分发的每个依赖的许可原文。
const licenses = [];
for (const [path, info] of Object.entries(lock.packages)) {
    const folder = join(root, path);
    if (!path || info.dev || info.devOptional || path.includes("@napi-rs/") || !existsSync(folder)) {
        continue;
    }
    const file = readdirSync(folder).find((name) => /^(licen[cs]e|copying)/i.test(name));
    // 有的包把许可写在 README 里。
    const readme = join(folder, "README.md");
    const text = file ? readFileSync(join(folder, file), "utf8") : existsSync(readme) ? readFileSync(readme, "utf8").match(/^#* ?licen[cs]e\n[\s\S]*/im)?.[0] || "" : "";
    licenses.push({
        name: path.split("node_modules/").pop(),
        version: info.version,
        license: info.license || "见许可原文",
        copyright: text.match(/^.*copyright (?:\(c\)|©|\d).*$/im)?.[0].trim() || "",
        text,
    });
}
// pdf.js 自带的字体、解码器和字符表各有自己的许可，附在它的许可原文后面。Liberation 字体不随软件分发，见下面的 ignore。
const pdfjs = join(root, "node_modules/pdfjs-dist");
const nested = ["cmaps", "iccs", "standard_fonts", "wasm"].flatMap((folder) =>
    readdirSync(join(pdfjs, folder))
        .filter((name) => name.startsWith("LICENSE") && name !== "LICENSE_LIBERATION")
        .map((name) => `${folder}/${name}\n\n${readFileSync(join(pdfjs, folder, name), "utf8")}`),
);
const pdfjsLicense = licenses.find((item) => item.name === "pdfjs-dist");
pdfjsLicense.copyright = "Copyright Mozilla Foundation";
pdfjsLicense.text = [pdfjsLicense.text, ...nested].join("\n\n----------------\n\n");
licenses.push({ name: "Electron", version: lock.packages["node_modules/electron"].version, license: "MIT", copyright: "Copyright (c) Electron contributors", text: readFileSync(join(root, "node_modules/electron/LICENSE"), "utf8") });
licenses.sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(join(root, "licenses.json"), JSON.stringify(licenses));
console.log(`许可 ${licenses.length} 项，缺原文：${licenses.filter((item) => !item.text).map((item) => item.name).join("、") || "无"}`);

// 2. 文字识别组件，只能在 Mac 上编译。
const helper = join(root, "helper/jei-helper");
if (mac) {
    run("swiftc", "-O", "-Xlinker", "-S", "-file-prefix-map", `${root}=.`, "-target", "arm64-apple-macos13.0", join(root, "helper/main.swift"), "-o", helper);
    chmodSync(helper, 0o755);
}

// 3. 打包。
// 图标用哪一个，以界面的 config.js 为准。
const letter = readFileSync(join(root, "ui/js/config.js"), "utf8").match(/icon: '(\w+)'/)[1];
const icon = join(root, "helper/AppIcon.icns");
if (mac) {
    const set = join(root, "helper/AppIcon.iconset");
    mkdirSync(set, { recursive: true });
    for (const size of [16, 32, 128, 256, 512]) {
        for (const scale of [1, 2]) {
            const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
            execFileSync("sips", ["-z", String(size * scale), String(size * scale), join(root, `ui/assets/icon/${letter}.png`), "--out", join(set, name)]);
        }
    }
    run("iconutil", "-c", "icns", set, "-o", icon);
}
// Electron 里的 Chromium 和 FFmpeg 的声明，在“开源许可”里可以打开。
const chromium = join(root, "node_modules/electron/dist/LICENSES.chromium.html");
const [output] = await packager({
    dir: root,
    out: join(root, "dist"),
    overwrite: true,
    name: "Just Edit It",
    platform: "darwin",
    arch: "arm64",
    appBundleId: "com.creaduck.just-edit-it",
    appVersion: version,
    appCategoryType: "public.app-category.graphics-design",
    // LSUIElement：以后台身份启动，再由 Induction 决定要不要显示在程序坞。
    extendInfo: { CreaDuckKit: cdkVersion("creaduck-kit.js"), CreaDuckInduction: cdkVersion("induction.js"), CreaDuckCharter: cdkVersion("charter.js"), CreaDuckCharterSHA256: charterSha256, CreaDuckAdslot: cdkVersion("adslot.js"), LSUIElement: true },
    ...(existsSync(icon) && { icon }),
    // 模块的整行注释和行尾注释里有开发记录，不随软件分发；代码不动。
    afterCopy: [async ({ buildPath }) => {
        const folder = join(buildPath, "lib/cdk");
        for (const name of readdirSync(folder).filter((name) => name.endsWith(".js"))) {
            const file = join(folder, name);
            const text = readFileSync(file, "utf8");
            writeFileSync(file, text.replace(/^[ \t]*\/\/.*$/gm, "").replace(/[ \t]{2,}\/\/ .*$/gm, ""));
            execFileSync(process.execPath, ["--check", file]);
        }
    }],
    extraResource: [chromium, ...["legal", "charter.json", "LICENSE", "NOTICE"].map((name) => join(root, name)), ...(existsSync(helper) ? [helper] : [])],
    ignore: [
        // 仓库里的说明文件，不随软件分发。
        /^\/(docs|\.gitignore|README\.md|AGENTS\.md|CHANGELOG\.md|CITATION\.cff|codemeta\.json|llms(-full)?\.txt)($|\/)/,
        /^\/(dist|test|helper|legal|charter\.json|LICENSE|NOTICE|lib\/cdk\/creaduck-ai\.js|build\.mjs|package-lock\.json)($|\/)/,
        // GPL 许可的备用字体，不随软件分发；PDF 没有内嵌字体时用系统字体。
        /pdfjs-dist\/standard_fonts\/.*liberation/i,
        /\.map$/,
        /node_modules\/@napi-rs\//,
        /\/prebuilds\/(?!darwin-arm64)/,
    ],
});
const bundle = join(output, "Just Edit It.app");
console.log(bundle);

// 安装包给所有人用：不能带这台电脑的路径、名字，也不能带密钥和用户数据。Electron 自带的文件只查这台电脑的信息。
const own = [`${homedir()}/`, hostname(), root, ...(process.env.JEI_PRIVATE || "").split(",")].map((word) => word.trim()).filter((word) => word.length > 3);
const secret = /sk-[A-Za-z0-9_-]{20,}|\/Users\/[\w.-]+\/|-----BEGIN [A-Z ]*PRIVATE KEY/;
const problems = [];
for (const entry of readdirSync(bundle, { recursive: true, withFileTypes: true })) {
    const file = join(entry.parentPath, entry.name);
    const name = relative(bundle, file);
    if (/(^|\/)(account|settings|creaduck|charter-consent|induction|ads)\.(json|key)$|\.DS_Store$/.test(name)) {
        problems.push(`${name}：不该带的文件`);
    }
    if (!entry.isFile()) {
        continue;
    }
    const text = readFileSync(file, "latin1");
    // 章程里公开的源码地址可以带账号名，其他地方不行。
    const lower = text.toLowerCase().replaceAll(String(charter.source_url || "\0").toLowerCase(), "");
    for (const word of own) {
        if (lower.includes(Buffer.from(word.toLowerCase()).toString("latin1"))) {
            problems.push(`${name}：含有本机或个人信息（第 ${own.indexOf(word) + 1} 项）`);
        }
    }
    const found = !name.startsWith("Contents/Frameworks/") && text.match(secret);
    if (found) {
        problems.push(`${name}：${found[0].slice(0, 12)}…`);
    }
}
if (problems.length) {
    throw new Error(`安装包没有通过检查：\n${problems.join("\n")}`);
}
console.log(`安装包检查通过：没有个人信息，查了 ${own.length} 个字词`);

// 4. 本机签名（没有开发者证书，只适合自己这台电脑），再装进“应用程序”。
if (mac) {
    run("xattr", "-cr", bundle);
    run("codesign", "--force", "--deep", "--sign", "-", bundle);
    run("codesign", "--verify", "--deep", "--strict", bundle);
    // dmg：软件加一个“应用程序”快捷方式。
    const disk = join(root, "dist/dmg");
    const dmg = join(root, `dist/Just Edit It-${version}.dmg`);
    rmSync(disk, { recursive: true, force: true });
    mkdirSync(disk);
    run("ditto", bundle, join(disk, basename(bundle)));
    symlinkSync("/Applications", join(disk, "Applications"));
    run("hdiutil", "create", "-volname", "Just Edit It", "-srcfolder", disk, "-format", "UDZO", "-ov", dmg);
    rmSync(disk, { recursive: true, force: true });
    console.log(dmg);
    if (process.argv.includes("--install")) {
        const target = join("/Applications", basename(bundle));
        const fresh = `${target}.new`;
        rmSync(fresh, { recursive: true, force: true });
        cpSync(bundle, fresh, { recursive: true, verbatimSymlinks: true });
        rmSync(target, { recursive: true, force: true });
        renameSync(fresh, target);
        run("codesign", "--verify", "--deep", "--strict", target);
        console.log(`已安装 ${target}`);
    }
}
