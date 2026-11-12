'use strict';

// ASAR layout for the Windows x64 Antigravity 2.31.2 desktop bundle.
const crypto = require('node:crypto');
const vm = require('node:vm');

const originalHash = '94452cf0ce71bb4c21cfbdd51b31c0c6404e7aeb99539bdecce8954175b9dbaf';
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function parse(archive) {
  const headerSize = archive.readUInt32LE(4);
  const jsonSize = archive.readUInt32LE(12);
  const start = 8 + headerSize;
  if (archive.readUInt32LE(0) !== 4 || headerSize !== archive.readUInt32LE(8) + 4 ||
      start > archive.length || 16 + jsonSize > start) {
    throw new Error('app.asar 的头部无效。');
  }
  const header = JSON.parse(archive.toString('utf8', 16, 16 + jsonSize));
  const files = new Map();
  function collect(directory, prefix) {
    for (const [name, entry] of Object.entries(directory.files)) {
      const file = prefix + name;
      if (entry.files) collect(entry, file + '/');
      else if (!entry.unpacked && !entry.link) files.set(file, entry);
    }
  }
  collect(header, '');
  return { header, files, data: archive.subarray(start) };
}

function readEntry(data, entry) {
  const offset = Number(entry.offset);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset + entry.size > data.length) {
    throw new Error('app.asar 的资源位置无效。');
  }
  return data.subarray(offset, offset + entry.size);
}

function readVersion(archive) {
  const { files, data } = parse(archive);
  const pkg = JSON.parse(readEntry(data, files.get('package.json')));
  if (pkg.name !== 'antigravity') throw new Error('所选目录内的应用并非 Antigravity。');
  return pkg.version;
}

function entryHashes(archive, names) {
  const { files, data } = parse(archive);
  return Object.fromEntries(names.map(name => [name, hash(readEntry(data, files.get(name)))]));
}

function localize(archive, patches, languageIndex, compatibleHashes) {
  if (!compatibleHashes && hash(archive) !== originalHash) throw new Error('桌面原始资源指纹校验失败。');
  const { header, files, data } = parse(archive);
  const knownFiles = new Map(Object.entries(patches).filter(([name]) => {
    if (!compatibleHashes) return true;
    const entry = files.get(name);
    return entry && compatibleHashes[name] === hash(readEntry(data, entry));
  }));
  if (knownFiles.size === 0) return null;
  const patchedFiles = knownFiles.size;
  const order = [...files.entries()].sort((a, b) => Number(a[1].offset) - Number(b[1].offset));
  const payload = [];
  let originalOffset = 0;
  let newOffset = 0;
  for (const [name, entry] of order) {
    const original = readEntry(data, entry);
    if (original.length && Number(entry.offset) !== originalOffset) {
      throw new Error('app.asar 的资源布局与适配构建不符。');
    }
    originalOffset += original.length;
    let next = original;
    const patch = knownFiles.get(name);
    if (patch) {
      const source = original.toString('utf8');
      const chunks = [];
      let offset = 0;
      for (const [start, expected, translations] of patch) {
        if (!expected || start < offset || source.slice(start, start + expected.length) !== expected) {
          throw new Error(`桌面文案原文校验失败：${name} / ${start}`);
        }
        chunks.push(source.slice(offset, start), translations[languageIndex]);
        offset = start + expected.length;
      }
      chunks.push(source.slice(offset));
      const localized = chunks.join('');
      new vm.Script(localized, { filename: name });
      next = Buffer.from(localized);
      const { algorithm, blockSize } = entry.integrity;
      if (algorithm !== 'SHA256' || !blockSize) throw new Error('app.asar 校验算法与适配构建不符。');
      const blocks = [];
      for (let i = 0; i < next.length; i += blockSize) blocks.push(hash(next.subarray(i, i + blockSize)));
      entry.integrity = { algorithm, hash: hash(next), blockSize, blocks };
      knownFiles.delete(name);
    }
    entry.offset = String(newOffset);
    entry.size = next.length;
    newOffset += next.length;
    payload.push(next);
  }
  if (knownFiles.size || originalOffset !== data.length) {
    throw new Error('未能定位所有桌面语言资源。');
  }
  const json = Buffer.from(JSON.stringify(header));
  const innerPayload = Math.ceil((4 + json.length) / 4) * 4;
  const pickle = Buffer.alloc(12 + innerPayload);
  pickle.writeUInt32LE(4, 0);
  pickle.writeUInt32LE(4 + innerPayload, 4);
  pickle.writeUInt32LE(innerPayload, 8);
  pickle.writeUInt32LE(json.length, 12);
  json.copy(pickle, 16);
  return { archive: Buffer.concat([pickle, ...payload]), patchedFiles };
}

module.exports = { originalHash, readVersion, entryHashes, localize };
