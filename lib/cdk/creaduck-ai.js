// CreaDuckKit 1.13.0 AI 类型识别和三档推荐（Node 18+，打包前用；无依赖）
// 1) 扫描：找出软件哪里用到 AI、各走哪条技术路线，写成 creaduck-ai.json（给 Charter 出厂检查用）
//      node creaduck-ai.js scan <软件源码目录> [--out 路径]   默认写到 <软件源码目录>/creaduck-ai.json；没用到 AI 也生成（ai 为 []）；--print 只打印
// 2) 对照中转站目录：每一类给出省钱 / 均衡 / 质量三档推荐（只读中转站 /v1/models 的 pick，和授权页同一套），缺的类型列出来
//      CREADUCK_API_KEY=… node creaduck-ai.js audit <creaduck-ai.json> [--write]
//      --write 把推荐和缺口写回 creaduck-ai.json；不加只打印。只读模型目录，不花积分。
// 运行时（软件里）：await kit.refresh(needs) 后用 kit.recommendations(needs)（见 creaduck-kit.js）。
//
// creaduck-ai.json 格式（version 1）：
// {
//   "version": 1, "app": "<bundle id 或软件名>", "scannedAt": "ISO 时间",
//   "ai": [                                   // 软件用到的每一类 AI；没用到 AI 的软件 ai 为 []，界面不显示推荐
//     { "need": "translate", "route": "creaduck",     // route：creaduck 走中转站 / other 走其他服务商 / local 本机完成
//       "where": ["main.js:120"], "note": "" }
//   ],
//   "other": [ { "where": "x.js:9", "hint": "api.openai.com" } ],   // 不经 CDK 的 AI 调用（要人确认，最好改走 CDK）
//   "audit": {                                // audit --write 写入
//     "checkedAt": "ISO 时间", "ok": true,
//     "needs": [ { "need": "translate", "name": "翻译", "cheap": "id", "balanced": "id", "quality": "id", "default": "id", "models": 12,
//                  "level": "ok", "missing": false } ],   // level：ok / partial（缺省钱或质量，提醒）/ untiered（图片视频有模型没三档，提醒）/ missing（没有均衡档，错误）
//     "missing": ["voiceChat"]                // 没有均衡档的类型：请中转站补（上架新模型要用户同意）
//   }
// }
'use strict';
const fs = require('fs');
const path = require('path');

const VERSION = '1.13.0';
const NEED_NAMES = { chat: '对话 / 文字整理', translate: '翻译', sttFile: '录音文件识别', sttRealtime: '实时语音识别', omni: '语音大模型（听音频回答）', tts: '语音合成（朗读）', voiceChat: '实时语音对话', image: '图片生成 / 改图', video: '视频生成' };

// —— 经 CDK 调用（JS + Swift）：调用写法 → need ——
const CDK_RULES = [
  { re: /\.chat\(\s*['"](chat|translate|omni)['"]/g, need: (m) => m[1] },                 // JS kit.chat('translate', …)
  { re: /\.chat\(\s*\.(chat|translate|omni)\b/g, need: (m) => m[1] },                     // Swift kit.chat(.translate, …)
  { re: /\.chatStream\(\s*\.(chat|translate|omni)\b/g, need: (m) => m[1] },
  { re: /\.chat(?:Stream)?\(\s*(?:via:|system:|messages:|model:|\{)/g, need: () => 'chat' },   // 没写用途 = chat
  { re: /\.transcribe\(/g, need: () => 'sttFile' },
  { re: /\.(?:realtime|realtimeRequest)\(/g, need: () => 'sttRealtime' },
  { re: /\.chatAudio\(/g, need: () => 'omni' },
  { re: /\.speak\(/g, need: () => 'tts' },
  { re: /\.voiceChat(?:Request)?\(/g, need: () => 'voiceChat' },
  { re: /\.(?:generateImage|imageModels)\(/g, need: () => 'image' },
  { re: /\.generateVideo\(|\/videos\/generations/g, need: () => 'video' },
];
// —— 本机完成（不花积分，不需要推荐） ——
const LOCAL_RULES = [
  { re: /SFSpeechRecognizer|SpeechAnalyzer|SpeechTranscriber/g, need: 'sttRealtime', note: '系统自带语音识别' },
  { re: /AVSpeechSynthesizer|NSSpeechSynthesizer|speechSynthesis\.speak/g, need: 'tts', note: '系统自带朗读' },
];
// —— 不经 CDK 的 AI 调用：要人确认 ——
const OTHER_HINTS = ['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com', 'dashscope', 'api.deepseek.com', 'ark.cn-beijing.volces.com',
  'openrouter.ai', 'api.moonshot', 'bigmodel.cn', 'api.siliconflow', 'api.groq.com', 'api.mistral.ai', 'localhost:11434', 'localhost:1234',
  'require(\'openai\')', 'from "openai"', "from 'openai'", '@anthropic-ai/sdk', 'whisper', 'api.deepgram.com', 'soniox'];

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.build', 'DerivedData', 'Pods', 'tests', 'test', '__tests__']);
const SKIP_FILES = new Set(['creaduck-kit.js', 'creaduck-ai.js', 'creaduck-hub.js', 'creaduck-settings.js', 'creaduck-balance-alert.js', 'induction.js', 'adslot.js', 'charter.js',
  'CreaDuckKit.swift', 'CreaDuckKitUI.swift', 'Induction.swift', 'Adslot.swift', 'Charter.swift']);
const EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.swift', '.html', '.vue']);

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name.startsWith('_backup')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) yield* walk(p); }
    else if (EXTS.has(path.extname(e.name)) && !SKIP_FILES.has(e.name)) yield p;
  }
}
const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;

/** 扫描源码目录，返回 creaduck-ai.json 的内容（不写文件） */
function scan(dir, { app } = {}) {
  const ai = new Map(), other = [];
  const add = (need, route, where, note) => {
    const k = need + '|' + route;
    if (!ai.has(k)) ai.set(k, { need, route, where: [], note: note || '' });
    const e = ai.get(k); if (!e.where.includes(where)) e.where.push(where);
  };
  for (const file of walk(dir)) {
    let text; try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    if (text.length > 2_000_000) continue;
    const rel = path.relative(dir, file);
    const taken = new Set();
    for (const r of CDK_RULES) {
      for (const m of text.matchAll(r.re)) {
        const ln = lineOf(text, m.index);
        if (taken.has(ln + ':' + m.index)) continue;
        taken.add(ln + ':' + m.index);
        add(r.need(m), 'creaduck', `${rel}:${ln}`);
      }
    }
    for (const r of LOCAL_RULES) for (const m of text.matchAll(r.re)) add(r.need, 'local', `${rel}:${lineOf(text, m.index)}`, r.note);
    for (const h of OTHER_HINTS) {
      let i = text.indexOf(h);
      while (i >= 0) { other.push({ where: `${rel}:${lineOf(text, i)}`, hint: h }); i = text.indexOf(h, i + h.length); }
    }
  }
  const order = Object.keys(NEED_NAMES);
  const list = [...ai.values()].sort((a, b) => order.indexOf(a.need) - order.indexOf(b.need) || a.route.localeCompare(b.route));
  return { version: 1, app: app || path.basename(path.resolve(dir)), scannedAt: new Date().toISOString(), ai: list, other };
}

/**
 * 对照中转站目录给三档推荐。kit 是已登录的 CreaDuckKit 实例。
 * 只看 route 为 creaduck 的 need；image 没有三档（中转站按 type 列出），只检查目录里有没有图片模型。
 */
async function audit(manifest, kit) {
  const needsUsed = [...new Set(manifest.ai.filter((x) => x.route === 'creaduck').map((x) => x.need))].filter((n) => NEED_NAMES[n]);
  if (needsUsed.length) await kit.refresh(needsUsed);
  const needs = kit.recommendations(needsUsed).map((r) => {
    // level：ok 三档齐 / partial 有均衡但缺省钱或质量（提醒）/ untiered 图片视频目录有模型但还没三档（提醒）/ missing 没有均衡档（错误）
    let level = r.missing ? 'missing' : (r.partial ? 'partial' : 'ok');
    if (r.missing && (r.need === 'image' || r.need === 'video') && r.models > 0) level = 'untiered';
    return { need: r.need, name: NEED_NAMES[r.need] || r.name, cheap: r.cheap && r.cheap.id, balanced: r.balanced && r.balanced.id,
      quality: r.quality && r.quality.id, default: r.default && r.default.id, models: r.models, level, missing: level === 'missing' };
  });
  const missing = needs.filter((n) => n.missing).map((n) => n.need);
  return { checkedAt: new Date().toISOString(), ok: missing.length === 0, needs, missing };
}

/** 给 Charter 出厂检查用：不联网，只看 creaduck-ai.json 本身。返回 { ok, errors, warnings } */
function check(manifest) {
  const errors = [], warnings = [];
  if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.ai)) return { ok: false, errors: ['creaduck-ai.json 格式不对（要 version 1 和 ai 数组）'], warnings };
  for (const x of manifest.ai) if (!NEED_NAMES[x.need] || !['creaduck', 'other', 'local'].includes(x.route)) errors.push(`未知的 need 或 route：${x.need} / ${x.route}`);
  const relay = manifest.ai.filter((x) => x.route === 'creaduck');
  if (relay.length && !manifest.audit) errors.push('还没对照中转站目录：运行 creaduck-ai.js audit <文件> --write');
  if (manifest.audit) {
    for (const n of manifest.audit.missing || []) errors.push(`中转站目录里「${NEED_NAMES[n] || n}」没有均衡档推荐，请中转站补`);
    for (const n of manifest.audit.needs || []) {
      if (n.level === 'partial') warnings.push(`「${NEED_NAMES[n.need] || n.need}」缺${[!n.cheap && '省钱', !n.quality && '质量'].filter(Boolean).join('和')}档，界面只显示有的档位`);
      if (n.level === 'untiered') warnings.push(`「${NEED_NAMES[n.need] || n.need}」目录里有模型，但还没有三档推荐`);
    }
    const audited = new Set((manifest.audit.needs || []).map((n) => n.need));
    for (const x of relay) if (!audited.has(x.need)) errors.push(`「${NEED_NAMES[x.need]}」没有对照过中转站目录，请重新 audit`);
  }
  for (const o of manifest.other || []) warnings.push(`${o.where} 有不经 CDK 的 AI 调用（${o.hint}），请确认，最好改走 CDK`);
  for (const x of manifest.ai.filter((y) => y.route === 'other')) warnings.push(`「${NEED_NAMES[x.need]}」走其他服务商`);
  return { ok: errors.length === 0, errors, warnings };
}

module.exports = { VERSION, NEED_NAMES, scan, audit, check };

// ———————————————————— 命令行 ————————————————————
if (require.main === module) {
  const [cmd, target, ...rest] = process.argv.slice(2);
  const flag = (f) => rest.includes(f);
  const opt = (f) => { const i = rest.indexOf(f); return i >= 0 ? rest[i + 1] : null; };
  (async () => {
    if (cmd === 'scan' && target) {
      const m = scan(target, { app: opt('--app') });
      if (flag('--print')) { console.log(JSON.stringify(m, null, 2)); return; }
      const out = opt('--out') || path.join(target, 'creaduck-ai.json');   // 没扫到 AI 也照样生成（ai 为 []），Charter 要读
      fs.writeFileSync(out, JSON.stringify(m, null, 2) + '\n');
      console.log(`已写入 ${out}：${m.ai.length ? m.ai.map((x) => `${x.need}/${x.route}`).join('、') : '没有用到 AI（ai 为空，不显示推荐）'}${m.other.length ? `；另有 ${m.other.length} 处不经 CDK 的调用要确认` : ''}`);
    } else if (cmd === 'audit' && target) {
      const m = JSON.parse(fs.readFileSync(target, 'utf8'));
      const { CreaDuckKit, memoryKeyStore } = require('./creaduck-kit.js');
      const key = process.env.CREADUCK_API_KEY;
      if (!key) { console.error('需要环境变量 CREADUCK_API_KEY（只读模型目录，不花积分）'); process.exit(2); }
      const kit = new CreaDuckKit({ client: 'creaduck-ai audit', scene: 'audit', base: process.env.CREADUCK_BASE || 'https://api.creaduck.com/v1', store: memoryKeyStore() });
      kit.setKey(key);
      m.audit = await audit(m, kit);
      if (flag('--write')) { fs.writeFileSync(target, JSON.stringify(m, null, 2) + '\n'); console.log(`已写回 ${target}`); }
      console.log(JSON.stringify(m.audit, null, 2));
      process.exit(m.audit.ok ? 0 : 1);
    } else if (cmd === 'check' && target) {
      const r = check(JSON.parse(fs.readFileSync(target, 'utf8')));
      console.log(JSON.stringify(r, null, 2));
      process.exit(r.ok ? 0 : 1);
    } else {
      console.log('用法：creaduck-ai.js scan <源码目录> [--out creaduck-ai.json] | audit <creaduck-ai.json> [--write] | check <creaduck-ai.json>');
      process.exit(2);
    }
  })().catch((e) => { console.error(e.message || e); process.exit(1); });
}
