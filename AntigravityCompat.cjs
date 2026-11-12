'use strict';

const crypto = require('node:crypto');
const contextWidth = 32;
const zipEndSignature = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const fuseSentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');

function readPe(executable) {
  if (executable.length < 64 || executable.readUInt16LE(0) !== 0x5a4d) return null;
  const pe = executable.readUInt32LE(60);
  if (pe + 24 > executable.length || executable.readUInt32LE(pe) !== 0x4550 ||
      executable.readUInt16LE(pe + 4) !== 0x8664) return null;
  const optional = pe + 24;
  const optionalSize = executable.readUInt16LE(pe + 20);
  const sectionCount = executable.readUInt16LE(pe + 6);
  const sectionTable = optional + optionalSize;
  if (optionalSize < 152 || sectionTable + sectionCount * 40 > executable.length ||
      executable.readUInt16LE(optional) !== 0x20b || executable.readUInt32LE(optional + 108) < 5) return null;
  const certificate = optional + 112 + 4 * 8;
  const signed = executable.readUInt32LE(certificate) !== 0 || executable.readUInt32LE(certificate + 4) !== 0;
  const dataSections = [];
  for (let i = 0; i < sectionCount; i++) {
    const section = sectionTable + i * 40;
    const flags = executable.readUInt32LE(section + 36);
    if ((flags & 0x40) === 0 || (flags & 0x20000000) !== 0) continue;
    const start = executable.readUInt32LE(section + 20);
    const end = start + executable.readUInt32LE(section + 16);
    if (end > start && end <= executable.length) dataSections.push({ start, end });
  }
  return { signed, dataSections };
}

function findRendererZip(executable, parseZip, unpack) {
  const pe = readPe(executable);
  if (!pe) throw new Error('未识别出 Windows x64 语言服务器文件格式。');
  if (pe.signed) throw new Error('语言服务器带有签名，已跳过修改以保留签名。');
  const matches = [];
  for (const section of pe.dataSections) {
    const bytes = executable.subarray(section.start, section.end);
    for (let end = bytes.indexOf(zipEndSignature); end !== -1; end = bytes.indexOf(zipEndSignature, end + 4)) {
      if (end + 22 > bytes.length) continue;
      const start = end - bytes.readUInt32LE(end + 12) - bytes.readUInt32LE(end + 16);
      const limit = end + 22 + bytes.readUInt16LE(end + 20);
      if (start < 0 || limit > bytes.length || bytes.readUInt32LE(start) !== 0x04034b50) continue;
      const zip = bytes.subarray(start, limit);
      try {
        const { entries } = parseZip(zip);
        const main = entries.get('main.js');
        const index = entries.get('index.html');
        if (main?.method === 8 && index && /src=["']\/?main\.js["']/.test(unpack(index).toString('utf8'))) {
          matches.push({ start: section.start + start, end: section.start + limit, zip });
        }
      } catch {
        // PE 数据区也可能包含与 ZIP 签名偶然相同的字节。
      }
    }
  }
  if (matches.length !== 1) throw new Error('未能唯一定位可识别的主界面 ZIP 资源。');
  return matches[0];
}

function canPatchDesktop(executable) {
  if (!readPe(executable)) return false;
  const sentinel = executable.indexOf(fuseSentinel);
  if (sentinel < 0 || executable.indexOf(fuseSentinel, sentinel + fuseSentinel.length) !== -1) return false;
  const wire = sentinel + fuseSentinel.length;
  // Electron V1 第 5 个 fuse 为内嵌 ASAR 完整性校验。仅在该检查原本关闭时替换 ASAR。
  return executable[wire] === 1 && executable[wire + 1] >= 5 && executable[wire + 6] === 0x30;
}

function contextHash(source, offset, before) {
  return crypto.createHash('sha256')
    .update(source.slice(offset - contextWidth, offset + before.length + contextWidth))
    .digest('hex');
}

function relocateEdits(source, manifest) {
  const byLiteral = new Map();
  const matches = [];
  for (const [offset, before, key, mode] of manifest.edits) {
    const fingerprint = manifest.compatibility.uiContexts[offset];
    if (!fingerprint || mode) continue;
    let positions = byLiteral.get(before);
    if (!positions) {
      positions = new Map();
      for (let at = source.indexOf(before); at !== -1; at = source.indexOf(before, at + before.length)) {
        if (at < contextWidth || at + before.length + contextWidth > source.length) continue;
        const hash = contextHash(source, at, before);
        positions.set(hash, positions.has(hash) ? null : at);
      }
      byLiteral.set(before, positions);
    }
    const at = positions.get(fingerprint);
    if (at === undefined || at === null) continue;
    positions.set(fingerprint, null);
    matches.push([at, before, key]);
  }
  return matches.sort((left, right) => left[0] - right[0]);
}

module.exports = { findRendererZip, canPatchDesktop, relocateEdits, contextHash };
