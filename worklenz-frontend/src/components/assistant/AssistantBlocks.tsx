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
import {
  CalendarOutlined,
  ClockCircleOutlined,
  DownloadOutlined,
  MessageOutlined,
  StarOutlined,
} from '@ant-design/icons';
import { IBrief, IBriefItem, IChartSpec, IKpi, tableToCsv } from './assistant-blocks';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  Filler,
  Legend,
  ChartTooltip
);

const AVATAR_COLORS = [
  '#e0443e',
  '#2f8f5b',
  '#7b5cff',
  '#c77d1a',
  '#1f7aec',
  '#0b8793',
  '#d6336c',
  '#7950f2',
];
/** The same project always gets the same colour. */
const avatarColor = (name: string) => {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
};

const ICONS = {
  overdue: <ClockCircleOutlined />,
  today: <CalendarOutlined />,
  waiting: <MessageOutlined />,
};

/**
 * Home: the board of the day (three numbers and the one thing to start with), then what is in each
 * group as a list: one row per task or project, with an Open button when it has a link.
 */
export const BriefCard = ({ brief }: { brief: IBrief }) => {
  const { t, i18n } = useTranslation('assistant');
  const groups: Array<{
    key: keyof typeof ICONS;
    label: string;
    items: IBriefItem[];
    empty: string;
    some: string;
  }> = [
    {
      key: 'overdue',
      label: t('briefOverdue', { defaultValue: 'Overdue' }),
      items: brief.overdue,
      empty: t('briefOverdueNone', { defaultValue: 'All on time' }),
      some: t('briefOverdueSome', { defaultValue: 'Past their due date' }),
    },
    {
      key: 'today',
      label: t('briefToday', { defaultValue: 'Due today' }),
      items: brief.today,
      empty: t('briefTodayNone', { defaultValue: 'A free day' }),
      some: t('briefTodaySome', { defaultValue: 'To finish today' }),
    },
    {
      key: 'waiting',
      label: t('briefWaiting', { defaultValue: 'Waiting for you' }),
      items: brief.waiting,
      empty: t('briefNothing', { defaultValue: 'Nothing here' }),
      some: t('briefWaitingSome', { defaultValue: 'Need your reply' }),
    },
  ];
  let date = '';
  try {
    date = new Date().toLocaleDateString(i18n?.language || undefined, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
  } catch {
    date = new Date().toDateString();
  }
  const listed = groups.filter(group => group.items.length);
  return (
    <div className="assistant-brief">
      <div className="assistant-brief__board">
        <div className="assistant-brief__head">
          <span className="assistant-brief__date">{date}</span>
          <span className="assistant-brief__heading">
            {t('briefTitle', { defaultValue: 'Your day' })}
          </span>
        </div>
        <div className="assistant-brief__groups">
          {groups.map(group => (
            <section
              key={group.key}
              className={`assistant-brief__group assistant-brief__group--${group.key}${group.items.length ? ' assistant-brief__group--some' : ''}`}
            >
              <span className="assistant-brief__label">
                {ICONS[group.key]}
                {group.label}
              </span>
              <span className="assistant-brief__count">{group.items.length}</span>
              <span className="assistant-brief__sub">
                {group.items.length ? group.some : group.empty}
              </span>
            </section>
          ))}
        </div>
        {brief.note && (
          <p className="assistant-brief__note" dir="auto">
            <StarOutlined aria-hidden />
            <span>{brief.note}</span>
          </p>
        )}
      </div>

      {listed.map(group => (
        <section key={group.key} className="assistant-brief__list" aria-label={group.label}>
          <span className={`assistant-brief__list-title assistant-brief__list-title--${group.key}`}>
            {group.label}
          </span>
          <ul>
            {group.items.map((item, index) => {
              const name = item.project || item.title;
              const meta = [
                item.project && item.project !== item.title ? item.project : '',
                item.detail,
                item.due,
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <li key={index} className="assistant-brief__item">
                  <span
                    className="assistant-brief__avatar"
                    style={{ background: avatarColor(name) }}
                    aria-hidden
                  >
                    {Array.from(name.trim())[0]?.toUpperCase() ?? '•'}
                  </span>
                  <span className="assistant-brief__text" dir="auto">
                    <span className="assistant-brief__title">{item.title}</span>
                    {meta && <span className="assistant-brief__meta">{meta}</span>}
                  </span>
                  {item.url && (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="assistant-brief__open"
                    >
                      {t('briefOpen', { defaultValue: 'Open' })}
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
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
  const palette = [
    token.colorPrimary,
    token.colorSuccess,
    token.colorWarning,
    token.colorError,
    token['purple-6'] ?? '#722ed1',
    token.colorInfo,
  ];
  const axis = {
    ticks: { color: token.colorTextSecondary, font: { size: 12 } },
    grid: { color: token.colorBorderSecondary },
  };
  const common = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: spec.series.length > 1 || spec.type === 'pie',
        labels: { color: token.colorText, boxWidth: 12 },
      },
      datalabels: { display: false },
    },
  };
  const datasets = spec.series.map((series, index) => ({
    label: series.name,
    data: series.values,
    backgroundColor:
      spec.type === 'pie'
        ? spec.labels.map((_, i) => palette[i % palette.length])
        : palette[index % palette.length],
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
        {spec.type === 'bar' && (
          <Bar
            data={data}
            options={{ ...common, scales: { x: axis, y: { ...axis, beginAtZero: true } } }}
          />
        )}
        {spec.type === 'line' && (
          <Line
            data={data}
            options={{ ...common, scales: { x: axis, y: { ...axis, beginAtZero: true } } }}
          />
        )}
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
      <Button
        size="small"
        type="text"
        icon={<DownloadOutlined />}
        onClick={download}
        className="assistant-table__download"
      >
        {t('downloadCsv', { defaultValue: 'Download CSV' })}
      </Button>
    </div>
  );
};
