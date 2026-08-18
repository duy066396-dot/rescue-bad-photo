/* 服务端图片校验：dataURL 解析、魔数、尺寸上限（含长边估算） */

const VALID_MIME = {
  "image/jpeg": [0xff, 0xd8, 0xff],
  "image/png": [0x89, 0x50, 0x4e, 0x47],
  "image/webp": [0x52, 0x49, 0x46, 0x46] // "RIFF"（webp 再验）
};

/* 从 dataURL 解析为 Buffer；非法返回 null */
function decodeDataUrl(dataUrl, maxBytes) {
  if (typeof dataUrl !== "string") return null;
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  if (buf.length === 0 || buf.length > maxBytes) return null;
  const magic = VALID_MIME[m[1]];
  for (let i = 0; i < magic.length; i++) {
    if (buf[i] !== magic[i]) return null;
  }
  if (m[1] === "image/webp") {
    // "WEBP" at offset 8
    if (buf.toString("ascii", 8, 12) !== "WEBP") return null;
  }
  return buf;
}

/* 从文件头读尺寸（不完整解码） */
function getImageSize(buf) {
  if (!buf || buf.length < 24) return null;
  // PNG: IHDR width/height @16/20
  if (buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG: 扫描 SOF 段
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) { off++; continue; }
      const marker = buf[off + 1];
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
      const len = buf.readUInt16BE(off + 2);
      if (len < 2) return null;
      // SOF0-3,5-7,9-11,13-15 含尺寸
      const sof = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf];
      if (sof.includes(marker) && off + 9 <= buf.length) {
        return { height: buf.readUInt16BE(off + 5), width: buf.readUInt16BE(off + 7) };
      }
      off += 2 + len;
    }
    return null;
  }
  // WebP
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const fourcc = buf.toString("ascii", 12, 16);
    if (fourcc === "VP8X" && buf.length >= 30) {
      return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    }
    if (fourcc === "VP8L" && buf.length >= 25) {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
    if (fourcc === "VP8 " && buf.length >= 30) {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
  }
  return null;
}

/* 校验：返回 { ok, buffer, size } 或 { ok:false, reason } */
function validateImage(dataUrl, opts) {
  const buf = decodeDataUrl(dataUrl, opts.maxImageBytes);
  if (!buf) return { ok: false, reason: "图片无效或超过大小限制（8MB）。" };
  const size = getImageSize(buf);
  if (size && (size.width > opts.maxLongEdge * 1.5 || size.height > opts.maxLongEdge * 1.5)) {
    return { ok: false, reason: `图片尺寸过大（长边 ${Math.max(size.width, size.height)}px），请先缩小后再试。` };
  }
  return { ok: true, buffer: buf, size };
}

module.exports = { decodeDataUrl, getImageSize, validateImage };
