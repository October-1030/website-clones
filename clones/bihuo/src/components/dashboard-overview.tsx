"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { DashIcon } from "@/components/dashboard-icons";
import { useAnalyticsClock } from "@/components/analytics-clock";
import type { GeoWorkflowData } from "@/lib/geo-workflow";
import type { Company } from "@/lib/workspace-data";
import { localDateKey, overviewAnalytics, platformShares } from "@/lib/workflow-analytics";
import "./dashboard-overview.css";

const allCompanies = "全部公司 · 汇总";

const metricHelp = {
  搜索问题: "当前公司与项目范围内已入库的搜索问题总数。生成任务里尚未确认入库的候选问题不计入；问题可用于文章创作与人工收录登记。",
  文章: "已创建的文章总数，包含由搜索问题生成的和手动创建的。",
  发布成功: "已手动登记发布成功且提供有效链接的任务数。未经外部平台核验。",
  "AI 收录检查": "本机登记和导入的收录记录总数，包含待确认、未发现和已收录状态；没有进行联网核验，不代表真实执行过平台查询。",
  关联文章收录: "登记命中或已收录，并关联当前范围内仍存在的自有文章的记录数；不是联网验证的引用结果。删除的文章不再计入。",
};

function OverviewHelp({ label, description }: { label: string; description: string }) {
  const tooltipId = useId();
  const [alignRight, setAlignRight] = useState(false);

  function positionTooltip(element: HTMLElement) {
    const tooltipWidth = Math.min(352, window.innerWidth * 0.7);
    setAlignRight(element.getBoundingClientRect().left + tooltipWidth > window.innerWidth - 20);
  }

  return (
    <span
      className="overview-help group relative inline-flex shrink-0 tracking-normal"
      onMouseEnter={(event) => positionTooltip(event.currentTarget)}
      onFocus={(event) => positionTooltip(event.currentTarget)}
    >
      <button
        type="button"
        aria-label={`${label}说明`}
        aria-describedby={tooltipId}
        className="inline-flex cursor-help text-[14px] leading-none text-[var(--cv-text-soft)] transition-colors hover:text-[var(--cv-signal)] focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cv-signal)]"
        onKeyDown={(event) => {
          if (event.key === "Escape") event.currentTarget.blur();
        }}
      >
        <DashIcon name="info" />
      </button>
      <span
        id={tooltipId}
        role="tooltip"
        className={`overview-help-tooltip invisible absolute bottom-[calc(100%+10px)] z-30 w-[min(352px,70vw)] rounded-[4px] bg-[#303133] px-[12px] py-[8px] text-left text-[12px] leading-[1.6] font-normal whitespace-normal text-white opacity-0 shadow-md transition-opacity group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 ${alignRight ? "right-0 after:right-[3px]" : "left-0 after:left-[3px]"}`}
      >
        {description}
      </span>
    </span>
  );
}

function ScopeSelect({ options, selectedValue, onSelect, label }: { options: { value: string; label: string }[]; selectedValue: string; onSelect: (value: string) => void; label: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const selectRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const selected = options.find((option) => option.value === selectedValue) ?? options[0];

  useEffect(() => {
    if (!isOpen) return;

    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !selectRef.current?.contains(event.target)) {
        setIsOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [isOpen]);

  function selectOption(option: { value: string; label: string }) {
    onSelect(option.value);
    setIsOpen(false);
    buttonRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape") {
      setIsOpen(false);
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((index) => isOpen
        ? (index + direction + options.length) % options.length
        : options.indexOf(selected));
      setIsOpen(true);
      return;
    }

    if (isOpen && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      setActiveIndex(event.key === "Home" ? 0 : options.length - 1);
    }

    if (isOpen && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      selectOption(options[activeIndex] ?? options[0]);
    }
  }

  return (
    <div
      ref={selectRef}
      className="relative w-[200px]"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setIsOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        aria-label={`数据总览${label}`}
        aria-controls={listId}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-activedescendant={isOpen ? `${listId}-${activeIndex}` : undefined}
        className="flex h-[36px] w-full items-center gap-[6px] rounded-full border border-[rgba(15,23,42,.15)] bg-[var(--cv-surface)] px-[12px] text-left text-[13px] leading-[24px] text-[var(--cv-text)] shadow-[inset_0_0_0_1px_var(--cv-line-strong)] transition-shadow hover:shadow-[inset_0_0_0_1px_var(--cv-signal)] focus-visible:shadow-[inset_0_0_0_1px_var(--cv-signal)] focus-visible:outline-none"
        onClick={() => {
          setActiveIndex(options.indexOf(selected));
          setIsOpen(!isOpen);
        }}
        onKeyDown={handleKeyDown}
      >
        <span className={`block size-[6.4px] shrink-0 rounded-full ${selected.value === "" ? "overview-scope-dot bg-[var(--cv-up)]" : "bg-[var(--cv-text-soft)]"}`} />
        <span className="min-w-0 flex-1 truncate">{selected.label}</span>
        <DashIcon name="chevronDown" className={`text-[14px] text-[var(--cv-text-soft)] transition-transform ${isOpen ? "rotate-180" : ""}`} />
      </button>
      {isOpen && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="absolute top-[calc(100%+8px)] right-0 z-20 max-h-[240px] w-full overflow-y-auto rounded-[4px] border border-[var(--cv-line)] bg-[var(--cv-surface)] py-[6px] shadow-[0_2px_12px_0_#0000001a]"
        >
          {options.map((option, index) => (
            <li
              id={`${listId}-${index}`}
              key={option.value}
              role="option"
              aria-selected={option === selected}
              className={`cursor-pointer px-[20px] py-[7px] text-[13px] leading-[20px] ${index === activeIndex ? "bg-[var(--cv-surface-muted)]" : ""} ${option === selected ? "font-semibold text-[var(--cv-signal)]" : "text-[var(--cv-text)]"}`}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => selectOption(option)}
            >
              {option.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MetricNode({ label, value = 0, isRoot = false, note, change }: { label: keyof typeof metricHelp; value?: number; isRoot?: boolean; note?: string; change: string }) {
  return (
    <div className={`flex flex-col gap-[4.8px] ${isRoot ? "min-w-0" : "min-w-[152px]"}`}>
      <span className={`flex items-center gap-[4.8px] text-[var(--cv-text-muted)] ${isRoot ? "text-[14px] leading-[21px]" : "text-[13px] leading-[19.5px]"}`}>
        {label}
        <OverviewHelp label={label} description={metricHelp[label]} />
      </span>
      <span className="flex items-baseline gap-[4.8px]">
        <span className={`font-[family-name:var(--cv-mono)] leading-[1.02] font-bold tracking-[-0.035em] text-[var(--cv-ink)] tabular-nums ${isRoot ? "text-[64px] max-[900px]:text-[48px]" : "text-[36px] max-[900px]:text-[30px]"}`}>{value}</span>
        {!isRoot && label !== "文章" && <span className="text-[14px] text-[var(--cv-text-soft)]">次</span>}
      </span>
      <span className="font-[family-name:var(--cv-mono)] text-[12px] leading-[18px] font-semibold text-[var(--cv-text-soft)]">{change}</span>
      {note && <span className="mt-[2.4px] text-[12px] leading-[18px] text-[var(--cv-text-soft)]">{note}</span>}
    </div>
  );
}

function BranchLink({ children }: { children: string }) {
  return (
    <div className="flex min-w-[144px] flex-col items-center gap-[4.8px] px-[20px] max-[900px]:min-w-[112px] max-[900px]:px-0">
      <span aria-hidden="true" className="overview-branch-arrow relative h-px w-full" />
      <span className="text-[11px] leading-[16.5px] whitespace-nowrap text-[var(--cv-text-soft)]">{children}</span>
    </div>
  );
}

function BranchTag({ children }: { children: string }) {
  return (
    <span className="ml-auto rounded-full border border-[var(--cv-line)] bg-[var(--cv-surface-muted)] px-[11.2px] py-[4.8px] text-[12px] leading-[18px] whitespace-nowrap text-[var(--cv-text-muted)] max-[900px]:ml-0">
      {children}
    </span>
  );
}

interface DashboardOverviewProps {
  companies: Company[];
  selectedCompanyId: string;
  selectedProjectId: string;
  onSelectCompany: (id: string) => void;
  onSelectProject: (id: string) => void;
  data: GeoWorkflowData;
}

export function DashboardOverview({ companies, selectedCompanyId, selectedProjectId, onSelectCompany, onSelectProject, data }: DashboardOverviewProps) {
  const now = useAnalyticsClock();
  const metrics = overviewAnalytics(data, now ?? new Date(0));
  const shares = platformShares(data);
  const selectedCompany = companies.find((company) => company.id === selectedCompanyId);
  const dateLabel = now ? localDateKey(now) : "—";
  return (
    <section aria-label="数据总览" className="relative w-full border border-[var(--cv-line)] bg-[var(--cv-surface)] text-[var(--cv-text)]">
      <header className="flex flex-wrap items-end justify-between gap-x-[24px] gap-y-[16px] px-[28px] pt-[28px] pb-[24px]">
        <div>
          <p className="mb-[8px] text-[12px] leading-[18px] font-medium tracking-[0.16em] text-[var(--cv-text-soft)]">数据总览</p>
          <h1 className="text-[clamp(29.6px,2.6vw,38px)] leading-[1.15] font-semibold tracking-[-0.03em]">工作台</h1>
          <p className="mt-[8px] text-[15px] leading-[22.5px] text-[var(--cv-text-muted)]">围绕搜索问题，一边产内容，一边查收录</p>
        </div>
        <div className="flex flex-wrap items-center gap-[9.6px]">
          <ScopeSelect options={[{ value: "", label: allCompanies }, ...companies.map((company) => ({ value: company.id, label: company.name }))]} selectedValue={selectedCompanyId} onSelect={onSelectCompany} label="公司范围" />
          {selectedCompany && <ScopeSelect options={[{ value: "", label: "全部项目 · 汇总" }, ...selectedCompany.projects.map((project) => ({ value: project.id, label: project.name }))]} selectedValue={selectedProjectId} onSelect={onSelectProject} label="项目范围" />}
          <time dateTime={now ? dateLabel : undefined} className="rounded-full border border-[var(--cv-line-strong)] bg-[var(--cv-surface)] px-[14.4px] py-[7.2px] font-[family-name:var(--cv-mono)] text-[13px] leading-[19.5px] text-[var(--cv-text-muted)]">截至 {dateLabel}</time>
        </div>
      </header>

      <div className="grid grid-cols-[auto_88px_minmax(0,1fr)] items-center px-[28px] pb-[28px] max-[1100px]:grid-cols-[minmax(0,1fr)] max-[1100px]:gap-[20px]">
        <div className="pr-[20px] max-[1100px]:pr-0">
          <MetricNode label="搜索问题" value={metrics.questions} change={now ? metrics.changes.questions.label : "正在计算时间范围"} isRoot />
          <p className="mt-[14.4px] max-w-[176px] text-[12px] leading-[18px] text-[var(--cv-text-soft)] max-[1100px]:max-w-none">问题是起点：内容围着它写，收录也围着它查</p>
        </div>
        <div aria-hidden="true" className="min-h-[208px] self-stretch max-[1100px]:hidden">
          <svg viewBox="0 0 88 240" preserveAspectRatio="none" fill="none" className="h-full w-full">
            <path d="M4,120 H26 C46,120 46,52 66,52 H88" stroke="var(--cv-line-strong)" strokeWidth="1.5" />
            <path d="M4,120 H26 C46,120 46,188 66,188 H88" stroke="var(--cv-line-strong)" strokeWidth="1.5" />
            <circle cx="4" cy="120" r="4" fill="var(--cv-signal)" />
          </svg>
        </div>
        <div className="flex flex-col gap-px rounded-[8px] border border-[var(--cv-line)] bg-[var(--cv-line)]">
          <div className="flex items-center rounded-t-[8px] bg-[var(--cv-surface)] px-[22.4px] py-[20px] max-[900px]:flex-wrap max-[900px]:gap-[16px]">
            <MetricNode label="文章" value={metrics.articles} change={now ? metrics.changes.articles.label : "正在计算时间范围"} note={`关联 ${metrics.linkedQuestionCount} 个搜索问题`} />
            <BranchLink>发布到各平台</BranchLink>
            <MetricNode label="发布成功" value={metrics.published} change="按手动登记的回执统计" note="待发布和审核中不计入" />
            <BranchTag>内容生产</BranchTag>
          </div>
          <div className="flex items-center rounded-b-[8px] bg-[var(--cv-surface)] px-[22.4px] py-[20px] max-[900px]:flex-wrap max-[900px]:gap-[16px]">
            <MetricNode label="AI 收录检查" value={metrics.indexChecks} change={now ? metrics.changes.indexChecks.label : "正在计算时间范围"} note={`本机记录 · 其中 ${metrics.included} 条标为已收录`} />
            <BranchLink>命中自有文章</BranchLink>
            <MetricNode label="关联文章收录" value={metrics.citations} change={now ? metrics.changes.citations.label : "正在计算时间范围"} note={`本机记录 · 涉及 ${metrics.citedArticles} 篇现存文章`} />
            <BranchTag>可见性监测</BranchTag>
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--cv-line)] px-[28px] pt-[24px] pb-[28px]">
        <div className="mb-[14.4px] flex flex-wrap items-baseline justify-between gap-[12px]">
          <span className="inline-flex items-center gap-[4.8px] text-[13px] leading-[19.5px] font-medium tracking-[0.12em] text-[var(--cv-text-muted)]">
            各 AI 平台收录占比
            <OverviewHelp label="各 AI 平台收录占比" description="仅统计本机标记为已收录且填写有效 HTTP(S) 证据链接的记录。占比为该平台条数除以所有平台的此类记录总数，未经联网核验。" />
          </span>
        </div>
        {shares.total ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="平台人工登记收录占比">
          {shares.shares.map((share) => <div key={share.platform} className="rounded-lg border border-[var(--cv-line)] px-3 py-2 text-sm">
            <div className="flex justify-between gap-3"><span>{share.platform}</span><span className="font-[family-name:var(--cv-mono)]">{share.percentage.toFixed(1)}%</span></div>
            <p className="mt-1 text-xs text-[var(--cv-text-soft)]">{share.count} / {shares.total} 条含链接登记</p>
          </div>)}
        </div> : <p className="text-[14px] leading-[21px] text-[var(--cv-text-soft)]">暂无含有效证据链接的收录登记</p>}
        <p className="mt-3 text-xs leading-5 text-[var(--cv-text-soft)]">人工登记，未经联网核验。{shares.missingEvidence > 0 ? `${shares.missingEvidence} 条已收录登记未提供有效 HTTP(S) 链接，不计入占比。` : ""}周变化按本地日期比较近 7 日与前 7 日新增，排除无效或未来时间。</p>
      </div>
    </section>
  );
}
