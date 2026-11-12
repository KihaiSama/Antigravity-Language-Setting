'use strict';

// 深度适配版本：Google Antigravity 2.31.2 · Windows x64 · Electron 44.9.1
// 本地 language_server 构建：CL 1019359392
// 仅支持下列 SHA-256 对应的安装构建。更新后请使用为新构建适配的脚本。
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

const version = '2.31.2';
const electronVersion = '44.9.1';
const originalExeHash = 'e40f0447109c43ece15e7025ca0864a138e0e16cb8864d4ccf64a00512a99e1a';
const originalZipHash = '4c1da7847abf2026bd5a928e37e34159a25741331a1eff75e72e0d25e2ab0ba7';
const originalUiHash = '00c7aa77bcd1f0bce710f98a97be1e10c0b0fe91770d79216c94b47f2e591308';
const exeLength = 197992960;
const zipStart = 173421241;
const zipEnd = 179285209;
const zipLength = zipEnd - zipStart;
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
  if (manifest.version !== version || manifest.mainSha256 !== originalUiHash || !manifest.native) {
    throw new Error('语言表与适配版本不匹配。');
  }
  return manifest;
}

function localize(data, index, manifest) {
  if (sha256(data) !== originalUiHash) throw new Error('main.js 指纹与适配构建不符。');
  const source = data.toString('utf8');
  const directive = "'use strict';";
  const tableName = '_$agL';
  if (!source.startsWith(directive) || source.includes(tableName)) {
    throw new Error('主界面语言表的插入位置无效。');
  }
  // 集中存放译文，使三种语言都能放进程序预留的 ZIP 区间。
  const dictionary = [];
  const dictionaryIndexes = new Map();
  const chunks = [];
  let start = directive.length;
  for (const [offset, before, key, suffix] of manifest.edits) {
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
  const localized = directive + `const ${tableName}=${JSON.stringify(dictionary)};\n` + chunks.join('');
  // 用 V8 只解析 JavaScript，验证替换结果的语法。
  new vm.Script(localized, { filename: 'Antigravity/main.js' });
  return Buffer.from(localized, 'utf8');
}

function buildZip(originalZip, index, manifest) {
  const { entries, end, centralSize } = parseZip(originalZip);
  const main = entries.get('main.js');
  const data = localize(unpack(main), index, manifest);
  const packed = compress(data);
  const replacements = new Map([
    ['main.js', { packed, size: data.length, crc: zlib.crc32(data), data }],
  ]);
  let growth = packed.length - main.packed.length;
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
  const zip = Buffer.concat([...locals, ...directory, newEnd, Buffer.alloc(-growth)]);
  if (offset + centralSize + newEnd.length - growth !== zip.length ||
      zip.length !== zipLength) throw new Error('重新打包的 ZIP 长度校验失败。');
  const check = parseZip(zip);
  for (const [name, replacement] of replacements) {
    if (!unpack(check.entries.get(name)).equals(replacement.data)) {
      throw new Error(`重新打包后资源校验失败：${name}`);
    }
  }
  return zip;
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

function inspectNative(installDir, stateDir) {
  const target = path.join(installDir, 'resources', 'app.asar');
  const stat = fs.lstatSync(target, { bigint: true });
  if (!stat.isFile()) throw new Error('app.asar 的文件类型与适配构建不符。');
  const current = fs.readFileSync(target);
  const foundVersion = native.readVersion(current);
  if (foundVersion !== version) {
    throw new Error(`检测到 Antigravity ${foundVersion}。此脚本深度适配 ${version}，本次未写入。`);
  }
  const hash = sha256(current);
  const backup = path.join(stateDir, 'original-desktop.asar');
  if (hash === native.originalHash) {
    return { target, stat, hash, backup, current, original: current, language: 'en' };
  }
  const language = readLocaleRecord(path.join(stateDir, `desktop-${hash}.locale`), 'app.asar', hash);
  const original = fs.readFileSync(backup);
  if (sha256(original) !== native.originalHash) throw new Error('原始桌面资源备份校验失败。');
  return { target, stat, hash, backup, current, original, language };
}

function readLocaleRecord(record, file, hash) {
  if (!fs.existsSync(record)) {
    throw new Error(`${file} 为未知构建或已有修改。本次未写入。SHA-256：${hash}`);
  }
  const language = fs.readFileSync(record, 'utf8').trim();
  if (!languages.has(language) || language === 'en') throw new Error('本地语言记录无效。');
  return language;
}

function inspect(installDir) {
  const target = path.join(installDir, 'resources', 'bin', 'language_server.exe');
  const stateDir = path.join(path.dirname(target), `.antigravity-language-${version}`);
  const desktop = inspectNative(installDir, stateDir);
  const stat = fs.lstatSync(target, { bigint: true });
  if (!stat.isFile() || stat.size !== BigInt(exeLength)) {
    throw new Error('language_server.exe 的类型或大小与适配构建不符。');
  }
  const current = fs.readFileSync(target);
  const prefix = current.subarray(0, zipStart);
  const suffix = current.subarray(zipEnd);
  const hash = sha256(current);
  const backup = path.join(stateDir, 'original-ui.zip');
  const app = { target, stat, hash, prefix, suffix, stateDir, backup, desktop };
  if (hash === originalExeHash) {
    return { ...app, originalZip: current.subarray(zipStart, zipEnd), language: 'en' };
  }
  const language = readLocaleRecord(path.join(stateDir, `${hash}.locale`), 'language_server.exe', hash);
  const originalZip = fs.readFileSync(backup);
  if (sha256(originalZip) !== originalZipHash || sha256(prefix, originalZip, suffix) !== originalExeHash) {
    throw new Error('英文原始资源备份或程序文件校验失败。');
  }
  return { ...app, originalZip, language };
}

function checkFileUnchanged(resource) {
  const current = fs.lstatSync(resource.target, { bigint: true });
  if (current.ino !== resource.stat.ino || current.size !== resource.stat.size ||
      current.mtimeNs !== resource.stat.mtimeNs || current.ctimeNs !== resource.stat.ctimeNs) {
    throw new Error('安装文件已被其他进程更新，请重新运行脚本。');
  }
}

function replaceResources(app, newDesktop, newZip, desktopHash, uiHash) {
  const desktop = app.desktop;
  const desktopChanged = desktopHash !== desktop.hash;
  const uiChanged = uiHash !== app.hash;
  let desktopStage;
  let uiStage;
  let desktopPublished = false;
  try {
    if (desktopChanged) desktopStage = stageFile(desktop.target, [newDesktop]);
    if (uiChanged) uiStage = stageFile(app.target, [app.prefix, newZip, app.suffix]);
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

function applyLanguage(installDir, language) {
  const app = inspect(installDir);
  const english = language === 'en';
  const manifest = english ? undefined : readManifest();
  const index = ['zh-CN', 'zh-TW', 'ja'].indexOf(language);
  const newZip = english ? app.originalZip : buildZip(app.originalZip, index, manifest);
  const newDesktop = english ? app.desktop.original : native.localize(app.desktop.original, manifest.native, index);
  const uiHash = sha256(app.prefix, newZip, app.suffix);
  const desktopHash = sha256(newDesktop);
  if (english && (uiHash !== originalExeHash || desktopHash !== native.originalHash)) {
    throw new Error('恢复结果与出厂文件的 SHA-256 不符。');
  }
  if (uiHash === app.hash && desktopHash === app.desktop.hash) {
    console.log(`当前已是 ${languages.get(language)}。`);
    return;
  }
  if (!english) {
    fs.mkdirSync(app.stateDir, { recursive: true });
    ensureBackup(app.backup, app.originalZip, originalZipHash);
    ensureBackup(app.desktop.backup, app.desktop.original, native.originalHash);
    // 先登记两个指纹。进程在两次替换之间退出时，仍可识别文件并重试或恢复英文。
    publishFile(path.join(app.stateDir, `${uiHash}.locale`), Buffer.from(language));
    publishFile(path.join(app.stateDir, `desktop-${desktopHash}.locale`), Buffer.from(language));
  }
  replaceResources(app, newDesktop, newZip, desktopHash, uiHash);
  console.log(`已切换为 ${languages.get(language)}。重新打开 Antigravity 后生效。`);
  console.log(`主界面 SHA-256 ${uiHash}\n桌面资源 SHA-256 ${desktopHash}`);
}

async function chooseLanguage() {
  console.log(`Antigravity 界面语言切换 · 深度适配 Windows x64 ${version}（Electron ${electronVersion}）`);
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
    console.log(`Switch-Antigravity-Language.cmd [zh-CN | zh-TW | ja | en | status] [--install-dir "安装目录"]\n深度适配 Windows x64 Antigravity ${version}，Electron ${electronVersion}。`);
    return;
  }
  action ??= await chooseLanguage();
  if (!action) return;
  const install = findInstall(installDir);
  if (action === 'status') {
    const app = inspect(install);
    console.log(`Antigravity ${version}\n${install}`);
    console.log(`主界面 · ${languages.get(app.language)} · SHA-256 ${app.hash}`);
    console.log(`桌面资源 · ${languages.get(app.desktop.language)} · SHA-256 ${app.desktop.hash}`);
    return;
  }
  applyLanguage(install, action);
}

main().catch(error => {
  console.error(`操作失败：${error.message}`);
  if (['EBUSY', 'EACCES', 'EPERM'].includes(error.code)) {
    console.error('请确认 Antigravity 已从系统托盘退出，且当前用户有权写入安装目录。');
  }
  process.exitCode = 1;
});
