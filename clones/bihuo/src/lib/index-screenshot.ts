const maxDataLength = 280_000;

function hasSignature(type: string, bytes: string) {
  switch (type) {
    case "image/png": return bytes.startsWith("\x89PNG\r\n\x1a\n");
    case "image/jpeg": return bytes.startsWith("\xff\xd8\xff");
    case "image/webp": return bytes.startsWith("RIFF") && bytes.slice(8, 12) === "WEBP";
    default: return false;
  }
}

export function isIndexScreenshot(value: unknown): value is string {
  if (typeof value !== "string" || value.length > maxDataLength) return false;
  const prefix = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(value);
  if (!prefix) return false;
  const data = value.slice(prefix[0].length);
  return data.length >= 24 && data.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(data) && hasSignature(prefix[1], atob(data.slice(0, 16)));
}

export async function prepareIndexScreenshot(file: File, signal: AbortSignal) {
  if (file.size > 12 * 1024 * 1024) throw new Error("截图超过 12 MB，请裁剪后重试。");
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (!hasSignature(file.type, String.fromCharCode(...bytes))) {
    throw new Error("请选择或粘贴 PNG、JPEG 或 WebP 格式的截图。");
  }
  signal.throwIfAborted();
  const image = await createImageBitmap(file).catch(() => {
    throw new Error("无法读取图片，请检查截图是否完整。");
  });
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("当前浏览器无法处理截图。");
    let scale = Math.min(1, 2400 / image.width, 4200 / image.height, Math.sqrt(5_000_000 / (image.width * image.height)));
    for (const quality of [0.93, 0.85, 0.78, 0.72]) {
      signal.throwIfAborted();
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", quality));
      if (!blob) break;
      if (blob.size * 4 / 3 + 32 <= maxDataLength) {
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error("截图读取失败，请重试。"));
          reader.readAsDataURL(blob);
        });
        if (isIndexScreenshot(data)) return data;
      }
      scale *= 0.8;
    }
    throw new Error("截图压缩后仍然过大，请只截取回答区域。");
  } finally {
    image.close();
  }
}
