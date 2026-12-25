"use client";

import { DashIcon } from "@/components/dashboard-icons";
import { useAnalyticsClock } from "@/components/analytics-clock";
import type { GeoWorkflowData } from "@/lib/geo-workflow";
import { monthlyAnalytics } from "@/lib/workflow-analytics";

function heatClass(value: number, maximum: number) {
  if (!value || !maximum) return "bg-[var(--cv-surface-muted)] text-[var(--cv-text-soft)]";
  const ratio = value / maximum;
  if (ratio <= 0.25) return "bg-[color-mix(in_srgb,var(--cv-signal)_12%,var(--cv-surface))] text-[var(--cv-ink)]";
  if (ratio <= 0.5) return "bg-[color-mix(in_srgb,var(--cv-signal)_30%,var(--cv-surface))] text-[var(--cv-ink)]";
  if (ratio <= 0.75) return "bg-[color-mix(in_srgb,var(--cv-signal)_55%,var(--cv-surface))] text-[var(--cv-ink)]";
  return "bg-[var(--cv-signal)] text-white";
}

export function MonthlyTrend({ data }: { data: GeoWorkflowData }) {
  const now = useAnalyticsClock();
  const trend = now ? monthlyAnalytics(data, now) : null;
  const hasData = trend?.rows.some((row) => row.values.some((value) => value > 0));
  return (
    <section className="dashboard-card dashboard-reveal" aria-labelledby="monthly-trend-heading">
      <header className="mb-6 pr-6 pb-1">
        <h2 className="dashboard-heading" id="monthly-trend-heading">月度趋势</h2>
        <p className="dashboard-subtitle">
          近 6 个月每月新增。色深表示该指标自身的相对高低，行与行独立标定
        </p>
      </header>
      {hasData && trend ? <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] border-separate border-spacing-2 text-sm">
          <caption className="sr-only">近六个月新增记录数量，按本地年月归类</caption>
          <thead><tr><th scope="col" className="pb-2 text-left font-medium text-(--cv-text-soft)">指标</th>{trend.months.map((month) => <th key={month.key} scope="col" className="pb-2 font-normal text-(--cv-text-soft)">{month.label}</th>)}</tr></thead>
          <tbody>{trend.rows.map((row) => <tr key={row.key}>
            <th scope="row" className="pr-2 text-left font-normal whitespace-nowrap">{row.label}</th>
            {row.values.map((value, index) => <td key={trend.months[index].key} title={`${trend.months[index].label} ${row.label}：${value}`} className={`rounded-md px-3 py-4 text-center font-[family-name:var(--cv-mono)] ${heatClass(value, Math.max(...row.values))}`}>{value}</td>)}
          </tr>)}</tbody>
        </table>
      </div> : <div className="flex min-h-48 flex-col items-center justify-center gap-2 text-(--cv-text-soft)">
        <DashIcon name="matrix" className="text-[26px] opacity-75" />
        <p className="text-[14px] leading-[21px]">{now ? "近 6 个月暂无月度数据" : "正在读取本地时间"}</p>
      </div>}
      <p className="mt-4 text-xs leading-5 text-(--cv-text-soft)">现存记录按创建时间统计，排除无效与未来日期。收录按导入和登记统计，发布仅计有回执的成功记录，均未经联网核验。</p>
    </section>
  );
}
