import Image from "next/image";
import { useLayoutEffect, useRef, useState } from "react";
import { isIndexScreenshot, prepareIndexScreenshot } from "@/lib/index-screenshot";
import styles from "./index-screenshot.module.css";

export function IndexScreenshotPreview({ value }: { value: string }) {
  const viewer = useRef<HTMLDialogElement>(null);
  const thumbnail = useRef<HTMLImageElement>(null);
  const [large, setLarge] = useState(false);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  if (!isIndexScreenshot(value)) return null;

  return <>
    <button type="button" className={styles.preview} aria-haspopup="dialog" onClick={() => {
      const img = thumbnail.current;
      setSize({ width: img?.naturalWidth || 60, height: img?.naturalHeight || 36 });
      viewer.current?.showModal();
    }}>
      <Image ref={thumbnail} unoptimized width={60} height={36} src={value} alt="" />
      查看回答截图
    </button>
    <dialog ref={viewer} aria-label="回答截图预览" className={styles.viewer} onClose={() => {
      setLarge(false);
      setSize(null);
    }}>
      <div className={styles.row}>
        <button type="button" className="geo-small-button" onClick={() => setLarge(!large)}>{large ? "适应窗口" : "原始大小"}</button>
        <button type="button" className="geo-small-button" onClick={() => viewer.current?.close()}>关闭预览</button>
      </div>
      {size && <div className={styles.viewport}>
        <Image unoptimized {...size} src={value} alt="回答截图" className={large ? styles.large : styles.fit} />
      </div>}
    </dialog>
  </>;
}

type ScreenshotProps = {
  value: string;
  onChange: (data: string) => void;
  onBusy: (busy: boolean) => void;
};

export function IndexScreenshotField({ value, onChange, onBusy }: ScreenshotProps) {
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useLayoutEffect(() => () => pending.current?.abort(), []);

  async function select(file?: File) {
    pending.current?.abort();
    const job = new AbortController();
    job.signal.addEventListener("abort", () => onBusy(false), { once: true });
    pending.current = job;
    setError("");
    setBusy(true);
    onBusy(true);
    try {
      if (!file) throw new Error("请复制一张截图后再粘贴。");
      const data = await prepareIndexScreenshot(file, job.signal);
      if (!job.signal.aborted) onChange(data);
    } catch (cause) {
      if (!job.signal.aborted) setError(cause instanceof Error ? cause.message : "无法处理截图，请重试。");
    } finally {
      if (!job.signal.aborted) {
        pending.current = null;
        setBusy(false);
        onBusy(false);
      }
    }
  }

  return <div role="group" aria-label="回答截图" className={styles.field} tabIndex={0} onPaste={event => {
    event.preventDefault();
    void select(event.clipboardData.files[0]);
  }}>
    <div className={styles.row}>
      <strong>回答截图（选填）</strong>
      <input hidden type="file" ref={input} aria-label="选择回答截图" accept="image/png,image/jpeg,image/webp" onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void select(file);
      }} />
      <button type="button" className="geo-small-button" onClick={() => input.current?.click()}>{value ? "替换截图" : "选择回答截图"}</button>
      {busy && <span role="status">正在处理截图…</span>}
      {value && <IndexScreenshotPreview value={value} />}
      {(busy || value) && <button type="button" className="geo-small-button" onClick={() => {
        pending.current?.abort();
        pending.current = null;
        setBusy(false);
        setError("");
        onChange("");
      }}>{value ? "移除截图" : "取消处理"}</button>}
    </div>
    <p className="geo-form-hint">点击此区域可粘贴截图。支持 PNG、JPEG、WebP，最大 12 MB。压缩后仅存本机，不上传。</p>
    {error && <p role="alert" className="workspace-form-error">{error}</p>}
  </div>;
}
