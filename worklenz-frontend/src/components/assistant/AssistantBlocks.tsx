import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip as ChartTooltip,
} from 'chart.js';
import { Button, theme } from '@/shared/antd-imports';
import { DownloadOutlined } from '@ant-design/icons';
import { IBrief, IBriefItem, IChartSpec, IKpi, tableToCsv } from './assistant-blocks';

ChartJS.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, ArcElement, Filler, Legend, ChartTooltip);

/** Home: the summary of the day, three groups of work. */
export const BriefCard = ({ brief }: { brief: IBrief }) => {
  const { t } = useTranslation('assistant');
  const groups: Array<{ key: string; label: string; items: IBriefItem[]; tone: string }> = [
    { key: 'overdue', label: t('briefOverdue', { defaultValue: 'Overdue' }), items: brief.overdue, tone: 'danger' },
    { key: 'today', label: t('briefToday', { defaultValue: 'Due today' }), items: brief.today, tone: 'accent' },
    { key: 'waiting', label: t('briefWaiting', { defaultValue: 'Waiting for you' }), items: brief.waiting, tone: 'muted' },
  ];
  return (
    <div className="assistant-brief">
      <div className="assistant-brief__groups">
        {groups.map(group => (
          <section key={group.key} className={`assistant-brief__group assistant-brief__group--${group.tone}`}>
            <header>
              <span className="assistant-brief__count">{group.items.length}</span>
              <span className="assistant-brief__label">{group.label}</span>
            </header>
            {group.items.length ? (
              <ul>
                {group.items.map((item, index) => (
                  <li key={index} dir="auto">
                    {item.url ? (
                      <a href={item.url} target="_blank" rel="noopener noreferrer" className="assistant-brief__title">
                        {item.title}
                      </a>
                    ) : (
                      <span className="assistant-brief__title">{item.title}</span>
                    )}
                    {(item.project || item.due || item.detail) && (
                      <span className="assistant-brief__meta">
                        {[item.project, item.due, item.detail].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="assistant-brief__empty">{t('briefNothing', { defaultValue: 'Nothing here' })}</p>
            )}
          </section>
        ))}
      </div>
      {brief.note && (
        <p className="assistant-brief__note" dir="auto">
          {brief.note}
        </p>
      )}
    </div>
  );
};

/** Reports: the few numbers that matter, at the top of a report. */
export const KpiRow = ({ kpis }: { kpis: IKpi[] }) => (
  <div className="assistant-kpis">
    {kpis.map((kpi, index) => (
      <div key={index} className="assistant-kpi">
        <span className="assistant-kpi__value" dir="auto">
          {kpi.value}
        </span>
        <span className="assistant-kpi__label" dir="auto">
          {kpi.label}
        </span>
        {kpi.note && (
          <span className="assistant-kpi__note" dir="auto">
            {kpi.note}
          </span>
        )}
      </div>
    ))}
  </div>
);

/** Reports: a chart in the app's colors. */
export const ChartBlock = ({ spec }: { spec: IChartSpec }) => {
  const { token } = theme.useToken();
  const palette = [token.colorPrimary, token.colorSuccess, token.colorWarning, token.colorError, token['purple-6'] ?? '#722ed1', token.colorInfo];
  const axis = { ticks: { color: token.colorTextSecondary, font: { size: 12 } }, grid: { color: token.colorBorderSecondary } };
  const common = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: spec.series.length > 1 || spec.type === 'pie', labels: { color: token.colorText, boxWidth: 12 } },
      datalabels: { display: false },
    },
  };
  const datasets = spec.series.map((series, index) => ({
    label: series.name,
    data: series.values,
    backgroundColor: spec.type === 'pie' ? spec.labels.map((_, i) => palette[i % palette.length]) : palette[index % palette.length],
    borderColor: spec.type === 'pie' ? token.colorBgContainer : palette[index % palette.length],
    borderRadius: spec.type === 'bar' ? 4 : 0,
    maxBarThickness: 36,
    tension: 0.3,
    pointRadius: 3,
  }));
  const data = { labels: spec.labels, datasets };
  return (
    <figure className="assistant-chart">
      {spec.title && <figcaption dir="auto">{spec.title}</figcaption>}
      <div className={`assistant-chart__canvas assistant-chart__canvas--${spec.type}`}>
        {spec.type === 'bar' && <Bar data={data} options={{ ...common, scales: { x: axis, y: { ...axis, beginAtZero: true } } }} />}
        {spec.type === 'line' && <Line data={data} options={{ ...common, scales: { x: axis, y: { ...axis, beginAtZero: true } } }} />}
        {spec.type === 'pie' && <Doughnut data={data} options={{ ...common, cutout: '58%' }} />}
      </div>
    </figure>
  );
};

/** A table of an answer, with a download as CSV. */
export const TableBlock = ({ children }: { children: React.ReactNode }) => {
  const { t } = useTranslation('assistant');
  const tableRef = useRef<HTMLTableElement | null>(null);
  const download = () => {
    if (!tableRef.current) return;
    const blob = new Blob([tableToCsv(tableRef.current)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `worklenz-report-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="assistant-table">
      <div className="assistant-table__scroll">
        <table ref={tableRef} dir="auto">
          {children}
        </table>
      </div>
      <Button size="small" type="text" icon={<DownloadOutlined />} onClick={download} className="assistant-table__download">
        {t('downloadCsv', { defaultValue: 'Download CSV' })}
      </Button>
    </div>
  );
};
