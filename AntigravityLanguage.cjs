'use strict';

// 深度适配版本：Google Antigravity 2.31.2 · Windows x64 · Electron 44.9.1
// 本地 language_server 构建：CL 1019359392
// 深度适配范围以原始文件指纹为准。其他构建会提示风险并尝试匹配界面资源。
// 主界面资源来自 language_server.exe 内嵌 ZIP，桌面菜单和对话框来自 app.asar。
// 每个补丁都核对原文与位置。还原时逐字节恢复两个原始资源并校验文件。
// 脚本使用 Node.js 24 的内置模块，可以离线运行。

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const vm = require('node:vm');
const readline = require('node:readline/promises');
const native = require('./AntigravityNative.cjs');
const compat = require('./AntigravityCompat.cjs');

const version = '2.31.2';
const electronVersion = '44.9.1';
const buildCl = '1019359392';
const supportedBuild = `Antigravity ${version}（Windows x64，Electron ${electronVersion}，CL ${buildCl}）`;
const compatibilityWarning = '版本或构建不匹配时仍会尝试切换，可能出现翻译缺失、界面显示异常或启动错误。';
const originalExeHash = 'e40f0447109c43ece15e7025ca0864a138e0e16cb8864d4ccf64a00512a99e1a';
const originalZipHash = '4c1da7847abf2026bd5a928e37e34159a25741331a1eff75e72e0d25e2ab0ba7';
const originalUiHash = '00c7aa77bcd1f0bce710f98a97be1e10c0b0fe91770d79216c94b47f2e591308';
const zipStart = 173421241;
const zipEnd = 179285209;
const languages = new Map([
  ['zh-CN', '简体中文'],
  ['zh-TW', '繁體中文'],
  ['ja', '日本語'],
  ['en', 'English（恢复原版）'],
]);

function sha256(...buffers) {
  const hash = crypto.createHash('sha256');
  for (const buffer of buffers) hash.update(buffer);
  return hash.digest('hex');
}

function findInstall(requestedDir) {
  const roots = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity'),
    process.env.USERPROFILE && path.join(process.env.USERPROFILE, 'AppData', 'Local', 'Programs', 'antigravity'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Antigravity'),
  ];
  const candidates = requestedDir ? [path.resolve(requestedDir)] : roots.filter(Boolean);
  const install = candidates.find(dir => fs.existsSync(path.join(dir, 'Antigravity.exe')));
  if (!install) {
    throw new Error('找不到 Antigravity.exe。可用 --install-dir 指定 Antigravity 的安装目录。');
  }
  return fs.realpathSync(install);
}

function parseZip(zip) {
  let endOffset = zip.length - 22;
  const searchLimit = Math.max(0, endOffset - 0xffff);
  while (endOffset >= searchLimit) {
    if (zip.readUInt32LE(endOffset) === 0x06054b50 &&
        endOffset + 22 + zip.readUInt16LE(endOffset + 20) === zip.length) break;
    endOffset--;
  }
  if (endOffset < searchLimit) throw new Error('找不到内嵌 ZIP 的目录结束记录。');
  const end = zip.subarray(endOffset, endOffset + 22);
  const count = end.readUInt16LE(10);
  const centralSize = end.readUInt32LE(12);
  const centralStart = end.readUInt32LE(16);
  if (centralStart + centralSize !== endOffset ||
      end.readUInt32LE(4) !== 0 || end.readUInt16LE(8) !== count) {
    throw new Error('内嵌 ZIP 的目录结构与适配构建不符。');
  }

  const entries = new Map();
  let centralOffset = centralStart;
  let nextLocalOffset = 0;
  for (let i = 0; i < count; i++) {
    const nameLength = zip.readUInt16LE(centralOffset + 28);
    const centralLength = 46 + nameLength + zip.readUInt16LE(centralOffset + 30) +
      zip.readUInt16LE(centralOffset + 32);
    const central = zip.subarray(centralOffset, centralOffset + centralLength);
    const name = central.toString('utf8', 46, 46 + nameLength);
    const localOffset = central.readUInt32LE(42);
    const method = central.readUInt16LE(10);
    if (central.readUInt32LE(0) !== 0x02014b50 || central.readUInt16LE(8) !== 0 ||
        localOffset !== nextLocalOffset || zip.readUInt32LE(localOffset) !== 0x04034b50 ||
        zip.readUInt16LE(localOffset + 6) !== 0 || (method !== 0 && method !== 8) ||
        entries.has(name)) {
      throw new Error('内嵌 ZIP 的文件记录与适配构建不符。');
    }
    const dataOffset = localOffset + 30 + zip.readUInt16LE(localOffset + 26) +
      zip.readUInt16LE(localOffset + 28);
    const dataEnd = dataOffset + central.readUInt32LE(20);
    if (dataEnd > centralStart) throw new Error('内嵌 ZIP 中的资源长度无效。');
    entries.set(name, {
      name,
      method,
      central,
      local: zip.subarray(localOffset, dataOffset),
      packed: zip.subarray(dataOffset, dataEnd),
      crc: central.readUInt32LE(16),
      size: central.readUInt32LE(24),
    });
    nextLocalOffset = dataEnd;
    centralOffset += centralLength;
  }
  if (centralOffset !== endOffset || nextLocalOffset !== centralStart) {
    throw new Error('内嵌 ZIP 包含未识别的数据。');
  }
  return { entries, end, centralSize };
}

function unpack(entry) {
  const data = entry.method === 8 ? zlib.inflateRawSync(entry.packed) : entry.packed;
  if (data.length !== entry.size || zlib.crc32(data) !== entry.crc) {
    throw new Error(`ZIP 资源校验失败：${entry.name}`);
  }
  return data;
}

function compress(data) {
  let best;
  for (const memLevel of [7, 6, 8, 9]) {
    const packed = zlib.deflateRawSync(data, { level: 9, memLevel });
    if (!best || packed.length < best.length) best = packed;
  }
  return best;
}

function readManifest() {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'AntigravityTranslations.json'), 'utf8'));
  if (manifest.version !== version || manifest.mainSha256 !== originalUiHash || !manifest.native ||
      !manifest.compatibility?.uiContexts || !manifest.compatibility?.desktopHashes) {
    throw new Error('语言表与适配版本不匹配。');
  }
  return manifest;
}

function localize(data, index, manifest) {
  const exactSource = sha256(data) === originalUiHash;
  const source = data.toString('utf8');
  const edits = exactSource ? manifest.edits : compat.relocateEdits(source, manifest);
  if (!edits.length) return null;
  const directive = /^\s*(?:"use strict"|'use strict')\s*;/.exec(source)?.[0] ?? '';
  const tableName = '_$agL';
  if ((exactSource && !directive) || source.includes(tableName)) {
    throw new Error('主界面语言表的插入位置无效。');
  }
  // 集中存放译文，使三种语言都能放进程序预留的 ZIP 区间。
  const dictionary = [];
  const dictionaryIndexes = new Map();
  const chunks = [];
  let start = directive.length;
  for (const [offset, before, key, suffix] of edits) {
    const after = manifest.strings[key]?.[index];
    if (!Number.isSafeInteger(offset) || offset < start || !before ||
        source.slice(offset, offset + before.length) !== before || !after) {
      throw new Error(`语言表原文校验失败，位置 ${offset}。`);
    }
    let replacement;
    if (suffix === 'expression') {
      replacement = '(' + after + ')';
    } else if (suffix === 'template') {
      replacement = '`' + after + '`';
    } else if (!directive) {
      replacement = ' ' + JSON.stringify(after);
    } else {
      if (!dictionaryIndexes.has(after)) {
        dictionaryIndexes.set(after, dictionary.length);
        dictionary.push(after);
      }
      const lookup = ` ${tableName}[${dictionaryIndexes.get(after)}]`;
      replacement = (suffix ? before + suffix : '') + lookup;
    }
    chunks.push(source.slice(start, offset), replacement);
    start = offset + before.length;
  }
  chunks.push(source.slice(start));
  const table = directive ? `const ${tableName}=${JSON.stringify(dictionary)};\n` : '';
  const localized = directive + table + chunks.join('');
  // 用 V8 只解析 JavaScript，验证替换结果的语法。
  new vm.Script(localized, { filename: 'Antigravity/main.js' });
  return { data: Buffer.from(localized, 'utf8'), patchedEdits: edits.length };
}

function buildZip(originalZip, index, manifest) {
  const { entries, end, centralSize } = parseZip(originalZip);
  const main = entries.get('main.js');
  if (main?.method !== 8) throw new Error('未识别出受支持的 main.js ZIP 记录。');
  const localized = localize(unpack(main), index, manifest);
  if (!localized) return null;
  const { data, patchedEdits } = localized;
  const packed = compress(data);
  const replacements = new Map([
    ['main.js', { packed, size: data.length, crc: zlib.crc32(data), data }],
  ]);
  const commentLength = end.readUInt16LE(20);
  let growth = packed.length - main.packed.length - commentLength;
  // ZIP 存在可执行文件的定长区间内。必要时重新压缩其他资源，保留其解压后的原始字节。
  const compressible = [...entries.values()]
    .filter(entry => entry.method === 8 && entry !== main && entry.packed.length > 100)
    .sort((left, right) => right.packed.length - left.packed.length);
  for (const entry of compressible) {
    if (growth <= 0) break;
    const raw = unpack(entry);
    const recompressed = compress(raw);
    if (recompressed.length >= entry.packed.length) continue;
    replacements.set(entry.name, { ...entry, packed: recompressed, data: raw });
    growth += recompressed.length - entry.packed.length;
  }
  if (growth > 0 || growth < -0xffff) throw new Error('重新打包的界面资源无法放入原 ZIP 区间。');

  const locals = [];
  const directory = [];
  let offset = 0;
  for (const entry of entries.values()) {
    const central = Buffer.from(entry.central);
    const replacement = replacements.get(entry.name);
    const local = replacement ? Buffer.from(entry.local) : entry.local;
    const bytes = replacement?.packed ?? entry.packed;
    if (replacement) {
      local.writeUInt32LE(replacement.crc, 14);
      local.writeUInt32LE(bytes.length, 18);
      local.writeUInt32LE(replacement.size, 22);
      central.writeUInt32LE(replacement.crc, 16);
      central.writeUInt32LE(bytes.length, 20);
      central.writeUInt32LE(replacement.size, 24);
    }
    central.writeUInt32LE(offset, 42);
    locals.push(local, bytes);
    directory.push(central);
    offset += local.length + bytes.length;
  }
  const newEnd = Buffer.from(end);
  newEnd.writeUInt32LE(offset, 16);
  newEnd.writeUInt16LE(-growth, 20);
  const comment = Buffer.alloc(-growth);
  const retained = Math.min(commentLength, comment.length);
  originalZip.copy(comment, 0, originalZip.length - commentLength, originalZip.length - commentLength + retained);
  const zip = Buffer.concat([...locals, ...directory, newEnd, comment]);
  if (offset + centralSize + newEnd.length - growth !== zip.length ||
      zip.length !== originalZip.length) throw new Error('重新打包的 ZIP 长度校验失败。');
  const check = parseZip(zip);
  for (const [name, replacement] of replacements) {
    if (!unpack(check.entries.get(name)).equals(replacement.data)) {
      throw new Error(`重新打包后资源校验失败：${name}`);
    }
  }
  return { zip, patchedEdits };
}

function stageFile(destination, buffers) {
  const temporary = path.join(path.dirname(destination), `.agy-language-${crypto.randomUUID()}.tmp`);
  try {
    const descriptor = fs.openSync(temporary, 'wx');
    try {
      for (const buffer of buffers) {
        let offset = 0;
        while (offset < buffer.length) {
          offset += fs.writeSync(descriptor, buffer, offset, buffer.length - offset);
        }
      }
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    return temporary;
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

function publishFile(destination, data) {
  const temporary = stageFile(destination, [data]);
  try {
    fs.renameSync(temporary, destination);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function readResource(target, kind, stateDir) {
  const stat = fs.lstatSync(target, { bigint: true });
  if (!stat.isFile()) throw new Error(`无法识别安装文件：${target}`);
  const current = fs.readFileSync(target);
  return { target, kind, stateDir, stat, current, hash: sha256(current) };
}

function readLanguage(language) {
  if (!languages.has(language) || language === 'en') throw new Error('本地语言记录无效。');
  return language;
}

function stockHash(resource) {
  return resource.kind === 'desktop' ? native.originalHash : originalExeHash;
}

function legacyRecord(resource, hash) {
  const prefix = resource.kind === 'desktop' ? 'desktop-' : '';
  return path.join(resource.stateDir, `${prefix}${hash}.locale`);
}

function compatPath(resource, hash, extension) {
  return path.join(resource.stateDir, 'compat', `${resource.kind}-${hash}.${extension}`);
}

function originalResource(resource) {
  const { kind, stateDir, hash, current } = resource;
  const expected = stockHash(resource);
  if (hash === expected) return { ...resource, original: current, originalHash: hash, language: 'en' };
  const legacy = legacyRecord(resource, hash);
  if (fs.existsSync(legacy)) {
    const language = readLanguage(fs.readFileSync(legacy, 'utf8').trim());
    let original;
    if (kind === 'desktop') {
      original = fs.readFileSync(path.join(stateDir, 'original-desktop.asar'));
    } else {
      const zip = fs.readFileSync(path.join(stateDir, 'original-ui.zip'));
      if (sha256(zip) !== originalZipHash) throw new Error('原始界面 ZIP 备份校验失败。');
      original = Buffer.concat([current.subarray(0, zipStart), zip, current.subarray(zipEnd)]);
    }
    if (sha256(original) !== expected) throw new Error('原始资源备份或程序文件校验失败。');
    return { ...resource, original, originalHash: expected, language };
  }
  const record = compatPath(resource, hash, 'json');
  if (fs.existsSync(record)) {
    const { originalHash, language } = JSON.parse(fs.readFileSync(record, 'utf8'));
    if (typeof originalHash !== 'string' || !/^[a-f0-9]{64}$/.test(originalHash)) {
      throw new Error('兼容模式的原始资源指纹记录无效。');
    }
    readLanguage(language);
    const original = fs.readFileSync(compatPath(resource, originalHash, 'bin'));
    if (sha256(original) !== originalHash) throw new Error('兼容模式的原始资源备份校验失败。');
    return { ...resource, original, originalHash, language };
  }
  return { ...resource, original: current, originalHash: hash, language: 'en' };
}

function inspect(installDir) {
  const target = path.join(installDir, 'resources', 'bin', 'language_server.exe');
  const stateDir = path.join(path.dirname(target), `.antigravity-language-${version}`);
  const desktop = originalResource(readResource(path.join(installDir, 'resources', 'app.asar'), 'desktop', stateDir));
  const installedVersion = native.readVersion(desktop.current);
  const app = originalResource(readResource(target, 'renderer', stateDir));
  const deep = installedVersion === version && desktop.originalHash === native.originalHash &&
    app.originalHash === originalExeHash;
  return { ...app, desktop, installedVersion, deep, installDir };
}

function checkFileUnchanged(resource) {
  const current = fs.lstatSync(resource.target, { bigint: true });
  if (current.ino !== resource.stat.ino || current.size !== resource.stat.size ||
      current.mtimeNs !== resource.stat.mtimeNs || current.ctimeNs !== resource.stat.ctimeNs) {
    throw new Error('安装文件已被其他进程更新，请重新运行脚本。');
  }
}

function replaceResources(app, newDesktop, uiParts, desktopHash, uiHash) {
  const desktop = app.desktop;
  const desktopChanged = desktopHash !== desktop.hash;
  const uiChanged = uiHash !== app.hash;
  let desktopStage;
  let uiStage;
  let desktopPublished = false;
  try {
    if (desktopChanged) desktopStage = stageFile(desktop.target, [newDesktop]);
    if (uiChanged) uiStage = stageFile(app.target, uiParts);
    checkFileUnchanged(desktop);
    checkFileUnchanged(app);
    if (desktopStage) {
      fs.renameSync(desktopStage, desktop.target);
      desktopPublished = true;
    }
    if (uiStage) {
      checkFileUnchanged(app);
      fs.renameSync(uiStage, app.target);
    }
  } catch (error) {
    if (desktopPublished) {
      try {
        if (sha256(fs.readFileSync(desktop.target)) !== desktopHash) {
          throw new Error('桌面资源已被其他进程更新。');
        }
        publishFile(desktop.target, desktop.current);
      } catch (rollbackError) {
        throw new Error(`${error.message}。自动还原桌面资源失败：${rollbackError.message}。请退出 Antigravity 后再次运行。`);
      }
    }
    throw error;
  } finally {
    for (const stage of [desktopStage, uiStage]) {
      if (stage) fs.rmSync(stage, { force: true });
    }
  }
}

function ensureBackup(destination, bytes, expectedHash) {
  if (!fs.existsSync(destination)) publishFile(destination, bytes);
  if (sha256(fs.readFileSync(destination)) !== expectedHash) {
    throw new Error(`原始资源备份校验失败：${path.basename(destination)}`);
  }
}

function saveOriginal(resource, patchedHash, language) {
  const { stateDir, kind, original, originalHash } = resource;
  fs.mkdirSync(stateDir, { recursive: true });
  if (originalHash === stockHash(resource)) {
    if (kind === 'desktop') {
      ensureBackup(path.join(stateDir, 'original-desktop.asar'), original, originalHash);
    } else {
      ensureBackup(path.join(stateDir, 'original-ui.zip'), original.subarray(zipStart, zipEnd), originalZipHash);
    }
    publishFile(legacyRecord(resource, patchedHash), Buffer.from(language));
    return;
  }
  fs.mkdirSync(path.join(stateDir, 'compat'), { recursive: true });
  const destination = compatPath(resource, patchedHash, 'json');
  if (fs.existsSync(legacyRecord(resource, patchedHash)) ||
      (fs.existsSync(destination) &&
       JSON.parse(fs.readFileSync(destination, 'utf8')).originalHash !== originalHash)) {
    throw new Error('此资源指纹已关联到不同的原始备份。');
  }
  ensureBackup(compatPath(resource, originalHash, 'bin'), original, originalHash);
  const record = Buffer.from(JSON.stringify({ originalHash, language }));
  publishFile(destination, record);
}

function attemptResource(app, label, build) {
  try {
    return build();
  } catch (error) {
    if (app.deep) throw error;
    console.warn(`${label}已跳过：${error.message}`);
    return null;
  }
}

function rendererPatch(app, index, manifest) {
  const original = app.original;
  const region = app.originalHash === originalExeHash
    ? { start: zipStart, end: zipEnd, zip: original.subarray(zipStart, zipEnd) }
    : compat.findRendererZip(original, parseZip, unpack);
  const result = buildZip(region.zip, index, manifest);
  if (!result) throw new Error('未匹配到语言表中可识别的界面文案。');
  return { parts: [original.subarray(0, region.start), result.zip, original.subarray(region.end)],
    patchedEdits: result.patchedEdits };
}

function desktopPatch(app, index, manifest) {
  if (!app.deep && !compat.canPatchDesktop(fs.readFileSync(path.join(app.installDir, 'Antigravity.exe')))) {
    throw new Error('无法确认桌面程序允许替换 ASAR 资源。');
  }
  const hashes = app.desktop.originalHash === native.originalHash ? undefined : manifest.compatibility.desktopHashes;
  const result = native.localize(app.desktop.original, manifest.native, index, hashes);
  if (!result) throw new Error('未匹配到语言表中可识别的桌面模块。');
  return result;
}

function applyLanguage(app, language) {
  const english = language === 'en';
  let uiParts = [app.original];
  let newDesktop = app.desktop.original;
  if (!english) {
    const manifest = readManifest();
    const index = ['zh-CN', 'zh-TW', 'ja'].indexOf(language);
    const renderer = attemptResource(app, '主界面', () => rendererPatch(app, index, manifest));
    const desktop = attemptResource(app, '桌面资源', () => desktopPatch(app, index, manifest));
    if (!renderer && !desktop) throw new Error('当前构建中没有可应用的翻译资源，安装文件未写入。');
    uiParts = renderer?.parts ?? [app.current];
    newDesktop = desktop?.archive ?? app.desktop.current;
    if (!app.deep) {
      console.log(`兼容模式匹配到主界面文案 ${renderer?.patchedEdits ?? 0} 处、桌面模块 ${desktop?.patchedFiles ?? 0} 个。`);
    }
  }
  const uiHash = sha256(...uiParts);
  const desktopHash = sha256(newDesktop);
  if (english && (uiHash !== app.originalHash || desktopHash !== app.desktop.originalHash)) {
    throw new Error('恢复结果与原始资源的 SHA-256 不符。');
  }
  if (uiHash === app.hash && desktopHash === app.desktop.hash) {
    console.log(english && !app.deep ? '当前已是切换前的原始资源。' : `当前可用资源已是 ${languages.get(language)}。`);
    return;
  }
  if (!english) {
    // 先登记指纹，便于替换过程意外中断后重试或恢复。
    if (uiHash !== app.hash) saveOriginal(app, uiHash, language);
    if (desktopHash !== app.desktop.hash) saveOriginal(app.desktop, desktopHash, language);
  }
  replaceResources(app, newDesktop, uiParts, desktopHash, uiHash);
  if (english) console.log('已恢复原始资源。重新打开 Antigravity 后生效。');
  else if (app.deep) console.log(`已切换为 ${languages.get(language)}。重新打开 Antigravity 后生效。`);
  else console.log(`已将匹配到的资源切换为 ${languages.get(language)}。重新打开 Antigravity 后生效。`);
  console.log(`主界面 SHA-256 ${uiHash}\n桌面资源 SHA-256 ${desktopHash}`);
}

async function chooseLanguage() {
  console.log(`Antigravity 界面语言切换 · 深度适配 ${supportedBuild}`);
  console.log(compatibilityWarning);
  console.log('请先从系统托盘退出 Antigravity。');
  const choices = [...languages];
  for (const [index, [, label]] of choices.entries()) console.log(`  ${index + 1}. ${label}`);
  console.log('  0. 退出');
  const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      const answer = (await terminal.question('输入编号并按 Enter：')).trim();
      if (answer === '0' || answer === '') return null;
      if (/^[1-4]$/.test(answer)) return choices[Number(answer) - 1][0];
      console.log('请输入 0 到 4。');
    }
  } finally {
    terminal.close();
  }
}

async function main() {
  if (Number(process.versions.node.split('.')[0]) < 24) {
    throw new Error('此脚本需要 Node.js 24 或更新版本。');
  }
  const args = process.argv.slice(2);
  let installDir;
  let action;
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === '--install-dir' && !installDir && args[0] && !args[0].startsWith('--')) {
      installDir = args.shift();
    } else if (!action && (languages.has(arg) || arg === 'status' || arg === '--help')) {
      action = arg;
    } else {
      throw new Error(`无法识别参数 ${arg}，可用 --help 查看用法。`);
    }
  }
  if (action === '--help') {
    console.log('Switch-Antigravity-Language.cmd [zh-CN | zh-TW | ja | en | status] [--install-dir "安装目录"]');
    console.log(`深度适配 ${supportedBuild}。`);
    console.log(compatibilityWarning);
    return;
  }
  action ??= await chooseLanguage();
  if (!action) return;
  const install = findInstall(installDir);
  const app = inspect(install);
  if (!app.deep) {
    console.warn(`兼容性提示：当前 Antigravity ${app.installedVersion} 或资源指纹与深度适配构建不匹配。\n深度适配 ${supportedBuild}。\n${compatibilityWarning}`);
  }
  if (action === 'status') {
    console.log(`Antigravity ${app.installedVersion}\n${install}`);
    const label = resource => !app.deep && resource.language === 'en' ? '原始资源' : languages.get(resource.language);
    console.log(`主界面 · ${label(app)} · SHA-256 ${app.hash}`);
    console.log(`桌面资源 · ${label(app.desktop)} · SHA-256 ${app.desktop.hash}`);
    return;
  }
  applyLanguage(app, action);
}

main().catch(error => {
  console.error(`操作失败：${error.message}`);
  if (['EBUSY', 'EACCES', 'EPERM'].includes(error.code)) {
    console.error('请确认 Antigravity 已从系统托盘退出，且当前用户有权写入安装目录。');
  }
  process.exitCode = 1;
});
