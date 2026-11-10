import type { ResourceRecord } from "@/components/resource-data";
import type { Book, Chapter } from "@/types/workspace";

export const continuationChapterCounts = [5, 8, 10] as const;
export type ContinuationChapterCount = (typeof continuationChapterCounts)[number];
export const defaultContinuationChapterCount = continuationChapterCounts[0];

export interface ContinuationSource {
  chapterId: string;
  chapters: Chapter[];
}

export function cutAtContinuationEnding(text: string, ending: string): string | undefined {
  if (!ending) return undefined;
  const index = text.indexOf(ending);
  return index === -1 ? undefined : text.slice(0, index + ending.length);
}

export function buildContinuationSource(chapters: Chapter[], chapterId: string, limit = 24000, previousChapters: ContinuationChapterCount | 3 = 3) {
  if (!Number.isInteger(limit) || limit < 1000) throw new Error("续写前文长度至少需要1000字符。");
  const currentIndex = chapters.findIndex((chapter) => chapter.id === chapterId);
  if (currentIndex < 0) return "";
  const recent = chapters.slice(Math.max(0, currentIndex - previousChapters), currentIndex + 1);
  const header = `以下是当前章及最多${previousChapters}章相邻前文，请承接人物状态、时间线和未完成冲突：`;
  const perChapter = Math.floor((limit - header.length - 2 * recent.length) / recent.length);
  const sections = recent.map((chapter) => {
    const heading = `【${chapter.title.slice(0, Math.min(70, Math.floor(perChapter / 3)))}】\n`;
    const body = chapter.content.trim() || "（本章尚未写正文）";
    const bodyBudget = perChapter - heading.length;
    return `${heading}${body.length > bodyBudget ? `…${body.slice(-(bodyBudget - 1))}` : body}`;
  });
  return `${header}\n\n${sections.join("\n\n")}`;
}

export function buildContinuationReference(book: Book, source: ContinuationSource, resources: ResourceRecord[]) {
  const currentIndex = source.chapters.findIndex(chapter => chapter.id === source.chapterId);
  if (currentIndex < 0) return "";

  const setting = book.description.trim().slice(0, 1000);
  const cards = resources.filter(card => card.bookId === book.id && (card.type === "character" || card.type === "term"))
    .map(card => {
      const detail = [card.content, card.personality, card.background, card.appearance].filter(Boolean).join("；").trim();
      return detail ? `- ${card.name}：${detail.slice(0, 500)}` : "";
    }).filter(Boolean).join("\n").slice(0, 2400);
  const summaries = source.chapters.slice(0, currentIndex).filter(chapter => chapter.summary.trim()).slice(-30).reverse()
    .map(chapter => `- ${chapter.title}：${chapter.summary.trim().slice(0, 250)}`).join("\n").slice(0, 2500);

  return [setting && `【作品设定】\n${setting}`, cards && `【人物卡与词条】\n${cards}`, summaries && `【此前章节概要（由近及远）】\n${summaries}`].filter(Boolean).join("\n\n");
}
