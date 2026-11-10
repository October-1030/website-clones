"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpen, Check, Copy, Download, LoaderCircle, Settings2, Sparkles, Square } from "lucide-react";
import { Modal } from "./Modal";
import { ContextPicker } from "./ContextPicker";
import { emptyResources, RESOURCE_STORAGE_KEY } from "./resource-data";
import { defaultOpening, formatWritingLength, type WritingLanguage } from "@/lib/golden-opening";
import { useLocalState } from "@/lib/use-local-state";
import { buildAIToolInstruction, findAITool } from "@/lib/ai-tools";
import { buildContinuationReference, buildContinuationSource, continuationChapterCounts, cutAtContinuationEnding, defaultContinuationChapterCount, type ContinuationChapterCount, type ContinuationSource } from "@/lib/continuation-source";
import type { Book } from "@/types/workspace";

interface AIToolDialogProps {
  name: string;
  books: Book[];
  initialInput?: string;
  initialBookId?: string;
  continuation?: ContinuationSource;
  onClose: () => void;
  onSave?: (bookId: string, text: string) => void | boolean;
  onUseResult?: (text: string) => void | boolean;
}

interface StreamItem { type: string; text?: string; error?: string; warning?: string }

export function AIToolDialog({ name, books, initialInput = "", initialBookId = "", continuation, onClose, onSave, onUseResult }: AIToolDialogProps) {
  const tool = findAITool(name);
  const [resources] = useLocalState(RESOURCE_STORAGE_KEY, emptyResources);
  const sourceBook = books.find(book => book.id === initialBookId);
  const [input, setInput] = useState(initialInput);
  const [plot, setPlot] = useState("");
  const [ending, setEnding] = useState("");
  const [extra, setExtra] = useState("");
  const [chapterRange, setChapterRange] = useState("");
  const [previousChapters, setPreviousChapters] = useState<ContinuationChapterCount>(defaultContinuationChapterCount);
  const [context, setContext] = useState(() => continuation && sourceBook ? buildContinuationReference(sourceBook, continuation, resources) : "");
  const [bookId, setBookId] = useState(initialBookId);
  const [words, setWords] = useState(tool.defaultWords);
  const [language, setLanguage] = useLocalState<WritingLanguage>("xingyue-output-language", "zh");
  const [result, setResult] = useState("");
  const [resultEnding, setResultEnding] = useState("");
  const [savedResult, setSavedResult] = useState(false);
  const [view, setView] = useState<"form" | "result">("form");
  const [connection, setConnection] = useState("deepseek");
  const [model, setModel] = useState("deepseek-v4-flash");
  const [apiKey, setApiKey] = useState("");
  const [server, setServer] = useState<{ configured: boolean; model: string | null }>({ configured: false, model: null });
  const [serverLoading, setServerLoading] = useState(true);
  const [settings, setSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const controllerRef = useRef<AbortController | null>(null);
  const endingMismatch = Boolean(resultEnding) && cutAtContinuationEnding(result, resultEnding) !== result.trimEnd();

  useEffect(() => {
    let active = true;
    fetch("/api/golden-opening", { cache: "no-store" }).then(response => response.json()).then((status: { configured: boolean; model: string | null }) => {
      if (!active) return;
      setServer(status);
      if (status.configured) setConnection("server");
    }).catch(() => {}).finally(() => { if (active) setServerLoading(false); });
    return () => { active = false; controllerRef.current?.abort(); };
  }, []);

  function stop() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setBusy(false);
    setMessage(result ? "已停止生成，已收到的内容已保留。" : "已停止生成。");
  }

  async function copy() {
    try { await navigator.clipboard.writeText(result); setMessage("结果已复制"); }
    catch { setError("复制失败，请选中文字后手动复制。"); }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([result], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `${name}.txt`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (serverLoading || controllerRef.current) return;
    if (!input.trim()) { setError(`请填写${tool.inputLabel}。`); return; }
    if ((connection === "deepseek" && !apiKey.trim()) || (connection === "server" && !server.configured)) {
      setError("请先在模型设置中填写 API Key，再开始生成。"); setSettings(true); return;
    }
    if (context.length > 6000) { setError("参考资料超过6000字符，请减少关联内容。"); return; }
    let instruction: string;
    try { instruction = buildAIToolInstruction(tool, language, chapterRange); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "请检查章号范围。"); return; }
    const exactEnding = continuation ? ending.trim() : "";
    const endingInstruction = exactEnding ? `\n\n指定最后一句（停笔点）：${JSON.stringify(exactEnding)}\n请在写到对应剧情时逐字输出引号内的完整句子，保留标点，不加外围引号。只在正文最后写一次，到此立即停笔。` : "";
    const controller = new AbortController(); controllerRef.current = controller;
    setBusy(true); setError(""); setMessage(""); setResult(""); setResultEnding(exactEnding); setSavedResult(false); setView("result");
    try {
      const response = await fetch("/api/golden-opening", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ task: "tool", connection, ...(connection === "deepseek" ? { apiKey, model } : {}), input: {
          ...defaultOpening, title: name.slice(0,30), theme: input.trim().slice(0,500), extra: extra.trim().slice(0,1000), words, language,
          customPrompt: `${instruction}\n\n用户素材：\n${input.trim()}${plot.trim() ? `\n\n本次后续剧情：\n${plot.trim()}` : ""}${extra.trim() ? `\n\n补充要求：\n${extra.trim()}` : ""}${endingInstruction}`,
          useCustom: true, context,
        } }),
      });
      if (controllerRef.current !== controller) return;
      if (!response.ok) { const body = await response.json().catch(() => null) as { error?: string } | null; throw new Error(body?.error || "生成请求失败，请稍后重试。"); }
      if (!response.body) throw new Error("模型未返回内容，请重试。");
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let pending = ""; let output = ""; let doneEvent = false;
      let warning = "";
      try {
        while (true) {
          const chunk = await reader.read(); pending += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
          if (controllerRef.current !== controller) return;
          const lines = pending.split("\n"); pending = lines.pop() || "";
          for (const line of lines) {
            if (!line.trim()) continue;
            const item = JSON.parse(line) as StreamItem;
            if (item.type === "error") throw new Error(item.error || "生成中断，请重试。");
            if (item.type === "delta" && item.text) {
              output += item.text;
              const stopped = cutAtContinuationEnding(output, exactEnding);
              if (stopped !== undefined) {
                setResult(stopped);
                setMessage("已在指定最后一句停笔，可以保存到作品。");
                controller.abort();
                return;
              }
              setResult(output);
            }
            if (item.type === "done") { doneEvent = true; warning = item.warning || ""; }
          }
          if (chunk.done) break;
        }
      } finally {
        reader.releaseLock();
      }
      if (!doneEvent) throw new Error("连接中断，已保留收到的内容。");
      if (!exactEnding) setMessage(warning || "生成完成，可以继续编辑、导出或保存到作品。");
    } catch (cause) {
      if (controllerRef.current === controller && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : "生成失败，请重试。");
    } finally {
      if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); }
    }
  }

  return <Modal title={name} onClose={() => { stop(); onClose(); }} wide className="ai-tool-modal">
    <form className="ai-tool-layout" onSubmit={generate}>
      <div className="ai-tool-tabs"><button type="button" className={view === "form" ? "active" : ""} onClick={() => setView("form")}>创作设定</button><button type="button" className={view === "result" ? "active" : ""} disabled={!result && !busy} onClick={() => setView("result")}>生成结果</button><button type="button" className="ml-auto" onClick={() => { setSettings(!settings); setView("form"); }}><Settings2 size={14} />模型设置</button></div>
      {error && <p className="ai-error" role="alert">{error}</p>}
      {message && <p className="ai-message" role="status">{message}</p>}
      {view === "form" ? <div className="ai-tool-form">
        <p className="text-sm leading-7 text-muted">{tool.description}</p>
        {settings && <section className="ai-settings"><label>连接方式<select className="form-input" value={connection} onChange={event => setConnection(event.target.value)}><option value="deepseek">DeepSeek</option><option value="server" disabled={!server.configured}>{server.configured ? `服务器模型 · ${server.model}` : "服务器模型（未配置）"}</option></select></label>{connection === "deepseek" && <><label>AI 模型<select className="form-input" value={model} onChange={event => setModel(event.target.value)}><option value="deepseek-v4-flash">DeepSeek V4 Flash</option><option value="deepseek-v4-pro">DeepSeek V4 Pro</option></select></label><label>API Key<input className="form-input" type="password" autoComplete="off" maxLength={512} value={apiKey} onChange={event => setApiKey(event.target.value)} placeholder="填写你的 DeepSeek API Key" /></label><small>密钥只保留在本次打开期间，内容会发送到所选模型。</small></>}</section>}
        {continuation && <div className="ai-form-row">
          <label>相邻前文章数<select className="form-input" value={previousChapters} onChange={event => setPreviousChapters(Number(event.target.value) as ContinuationChapterCount)}>{continuationChapterCounts.map(count => <option key={count} value={count}>{count} 章</option>)}</select></label>
          <button type="button" className="subtle-button self-end" onClick={() => setInput(buildContinuationSource(continuation.chapters, continuation.chapterId, 24000, previousChapters))}>替换为所选前文</button>
        </div>}
        <label>{tool.inputLabel}<textarea autoFocus className="form-input ai-main-input" maxLength={24000} value={input} onChange={event => setInput(event.target.value)} placeholder={tool.inputHint} /></label>
        {tool.chapterRange && <label>章号范围（选填）<input className="form-input" maxLength={25} value={chapterRange} onChange={event => setChapterRange(event.target.value)} placeholder="例如 7–10，单章填 7" /></label>}
        {continuation && <label>本次后续剧情（选填）<textarea className="form-input min-h-24" maxLength={1500} value={plot} onChange={event => setPlot(event.target.value)} placeholder="写明这次要发生的事；多章可按章列出，或指明关联细纲的章号。" /></label>}
        {continuation && <label>指定最后一句（选填）<input className="form-input" maxLength={200} value={ending} onChange={event => setEnding(event.target.value)} placeholder="填写要作为结尾的完整一句话，含标点" /><small>系统在正文首次出现这句原文时停笔。请选一句只会在结尾出现的话。</small></label>}
        <label>补充要求<textarea className="form-input min-h-24" maxLength={2000} value={extra} onChange={event => setExtra(event.target.value)} placeholder="文风、视角、格式、需要避免的内容……" /></label>
        <ContextPicker books={books} initialBookId={initialBookId} onApply={setContext} />
        <label>参考资料<textarea className="form-input min-h-24" value={context} onChange={event => setContext(event.target.value)} /><small>{continuation ? "已尝试带入本作品的设定、人物卡、词条和此前章节概要。可编辑或手动关联更多资料。 " : ""}{context.length}/6000 字符</small></label>
        <label>输出语言<select className="form-input" value={language} disabled={busy} onChange={event => { try { setLanguage(event.target.value as WritingLanguage); } catch { setError("语言设置保存失败，请检查浏览器存储空间。"); } }}><option value="zh">中文</option><option value="en">English（英文）</option></select></label>
        <div className="ai-form-row"><label>目标长度<select className="form-input" value={words} onChange={event => setWords(Number(event.target.value))}>{[1000, 2000, 3000, 6000].map(value => <option key={value} value={value}>约 {formatWritingLength(value, language)}</option>)}</select></label>{onSave && <label>保存目标作品<select className="form-input" value={bookId} onChange={event => setBookId(event.target.value)}><option value="">暂不选择保存作品</option>{books.filter(book => book.status === "active").map(book => <option key={book.id} value={book.id}>{book.title}</option>)}</select></label>}</div>
      </div> : <div className="ai-result-view">
        {busy && <p className="flex items-center gap-2 text-primary"><LoaderCircle className="animate-spin" size={16} />正在生成……</p>}
        {endingMismatch && !busy && <p className="ai-error" role="alert">正文还没有在指定句子处结束。可以编辑正文，让它停在「{resultEnding}」后再保存，或重新生成。</p>}
        <textarea className="form-input ai-result" aria-label="生成结果" value={result} readOnly={busy} onChange={event => { setResult(event.target.value); setSavedResult(false); setMessage(""); }} placeholder="生成的内容会出现在这里" />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="subtle-button" disabled={!result} onClick={copy}><Copy size={14} />复制</button>
          <button type="button" className="subtle-button" disabled={!result} onClick={download}><Download size={14} />导出 TXT</button>
          {onUseResult && <button type="button" className="primary-button" disabled={!result || busy || endingMismatch} onClick={() => { try { const applied = onUseResult(result); if (applied !== false) setMessage("结果已应用到当前内容。"); } catch (cause) { setError(cause instanceof Error ? cause.message : "结果应用失败，请检查生成格式。"); } }}><Sparkles size={14} />应用结果</button>}
          {bookId && onSave && <button type="button" className="subtle-button" disabled={!result || busy || savedResult || endingMismatch} onClick={() => { try { const saved = onSave(bookId, result); if (saved === false) { setError("保存到作品失败：所选作品不存在或已归档。"); return; } setSavedResult(true); setMessage("已追加到所选作品的新章节，关闭窗口后可在章节列表查看。"); } catch (cause) { setError(cause instanceof Error ? cause.message : "保存到作品失败，请重试。"); } }}>{savedResult ? <Check size={14} /> : <BookOpen size={14} />}{savedResult ? "已保存到作品" : "保存到作品"}</button>}
        </div>
      </div>}
      <footer className="ai-tool-footer"><span>{serverLoading ? "正在检查服务器模型…" : connection === "server" && server.configured ? server.model : apiKey ? model : "尚未配置模型"}</span>{busy ? <button type="button" className="subtle-button text-red-600" onClick={stop}><Square size={14} />停止生成</button> : <button type="submit" className="primary-button" disabled={serverLoading}><Sparkles size={15} />{result ? "重新生成" : "开始生成"}</button>}</footer>
    </form>
  </Modal>;
}
