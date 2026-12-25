export const localDocumentAccept = ".txt,.md,.markdown,.csv,.json,.docx";

// Validate ZIP directory sizes before inflating a DOCX. External references are never loaded.
export function validateDocxArchive(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  if (view.byteLength < 22) throw new Error("DOCX 文件损坏或不是有效文档。");
  let end = -1;
  for (let offset = view.byteLength - 22; offset >= Math.max(0, view.byteLength - 65557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) { end = offset; break; }
  }
  if (end < 0) throw new Error("DOCX 文件损坏或不是有效文档。");
  const count = view.getUint16(end + 10, true);
  if (count > 5000 || view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) throw new Error("DOCX 结构过大或不支持分卷文件。");
  let cursor = view.getUint32(end + 16, true);
  let decoded = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50) throw new Error("DOCX 文件目录损坏。");
    if (view.getUint16(cursor + 8, true) & 1) throw new Error("请先解除 DOCX 的密码保护。");
    decoded += view.getUint32(cursor + 24, true);
    if (decoded > 20 * 1024 * 1024) throw new Error("DOCX 解压内容超过 20MB，请缩小文档后再导入。");
    cursor += 46 + view.getUint16(cursor + 28, true) + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true);
  }
  if (cursor > end) throw new Error("DOCX 文件目录越界。");
}

export async function readLocalDocument(file: Pick<File, "name" | "size" | "text" | "arrayBuffer">, maxChars: number) {
  const extension = file.name.slice(file.name.lastIndexOf(".")).toLocaleLowerCase();
  if (!localDocumentAccept.split(",").includes(extension)) throw new Error("支持 TXT、Markdown、CSV、JSON 和 DOCX；PDF、旧版 DOC 与扫描件暂不解析。");
  if (file.size > 10 * 1024 * 1024) throw new Error("文件不能超过 10MB。");
  let text: string;
  if (extension === ".docx") {
    const buffer = await file.arrayBuffer();
    validateDocxArchive(buffer);
    try { text = (await (await import("mammoth/mammoth.browser.js")).extractRawText({ arrayBuffer: buffer })).value; }
    catch { throw new Error("无法读取 DOCX 正文，请检查文件是否完整并解除密码保护。"); }
  } else text = await file.text();
  if (!text.trim()) throw new Error("没有可读取的正文。图片、扫描件和空文档请先转换成文本。");
  if (text.includes("\u0000")) throw new Error("文件包含二进制内容，请选择文本或 DOCX 文档。");
  if (text.length > maxChars) throw new Error(`正文超过 ${maxChars} 字符，请拆分；不会截断原文。`);
  return text;
}
