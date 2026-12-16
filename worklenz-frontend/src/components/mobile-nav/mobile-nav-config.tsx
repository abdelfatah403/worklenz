import {
  ArrowLeftRight,
  BadgeDollarSign,
  Building2,
  CalendarClock,
  CalendarDays,
  ChartGantt,
  ChartNoAxesCombined,
  ChartPie,
  Clock,
  Compass,
  Download,
  Eye,
  FileText,
  Flag,
  Folder,
  FolderKanban,
  Gauge,
  HeartPulse,
  History,
  Hourglass,
  Inbox,
  LayoutDashboard,
  LayoutTemplate,
  ListChecks,
  ListTodo,
  MessagesSquare,
  ReceiptText,
  Repeat,
  Settings,
  Share2,
  ShieldCheck,
  Stamp,
  Table2,
  Trash2,
  TrendingUp,
  Users,
  Video,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { NavItem, SurfaceKey } from '@/features/navigation/nav-registry.types';

interface MobileNavConfig {
  /** Most important first. The first four this user can see go on the bar, the rest are stand-ins
      for ones their role or the Customize dialog hides. */
  rank: string[];
  icons: Record<string, LucideIcon>;
  /** Pages with a shorter name for the bar, under `short` in mobile-nav.json. */
  short?: Record<string, 'inbox' | 'timeEntries'>;
}

// Classic Reporting isn't here: it lists its own items (pages/reporting/sidebar).
export const MOBILE_NAV_CONFIG: Record<Exclude<SurfaceKey, 'reporting'>, MobileNavConfig> = {
  home: {
    rank: ['my-tasks', 'inbox', 'overview', 'meetings', 'calendar', 'todo', 'log-time', 'my-team'],
    icons: {
      overview: LayoutDashboard,
      'my-tasks': ListChecks,
      calendar: CalendarDays,
      meetings: Video,
      inbox: Inbox,
      'log-time': Clock,
      todo: ListTodo,
      'my-team': Users,
    },
    short: { inbox: 'inbox' },
  },
  planner: {
    rank: ['schedule', 'timeline', 'workload'],
    icons: { schedule: Table2, timeline: ChartGantt, workload: Gauge },
  },
  projects: {
    rank: [
      'all-projects',
      'time-entries',
      'files',
      'docs',
      'recurring-tasks',
      'templates',
      'trash',
    ],
    icons: {
      'all-projects': LayoutDashboard,
      'time-entries': Clock,
      'recurring-tasks': Repeat,
      files: Folder,
      docs: FileText,
      templates: LayoutTemplate,
      trash: Trash2,
    },
    short: { 'time-entries': 'timeEntries' },
  },
  finance: {
    rank: [
      'overview',
      'invoices',
      'expenses',
      'budgets',
      'profitability',
      'billable-time',
      'utilization',
      'forecasts',
    ],
    icons: {
      overview: LayoutDashboard,
      profitability: TrendingUp,
      budgets: ChartPie,
      invoices: ReceiptText,
      expenses: Wallet,
      'billable-time': BadgeDollarSign,
      utilization: Gauge,
      forecasts: Compass,
    },
  },
  'client-portal': {
    rank: [
      'overview',
      'clients',
      'projects',
      'discussions',
      'approvals',
      'change-requests',
      'invoices',
      'quotes',
      'audit-log',
      'settings',
      'preview',
    ],
    icons: {
      overview: LayoutDashboard,
      clients: Building2,
      projects: FolderKanban,
      approvals: Stamp,
      'change-requests': ArrowLeftRight,
      discussions: MessagesSquare,
      quotes: FileText,
      invoices: ReceiptText,
      'audit-log': History,
      settings: Settings,
      preview: Eye,
    },
  },
  'team-lead-reports': {
    rank: ['overview', 'export'],
    icons: { overview: LayoutDashboard, export: Download },
  },
};

/** An item's icon, the same on the sidebar, the phone bar and the Customize dialog. */
export const getNavItemIcon = (surfaceKey: Exclude<SurfaceKey, 'reporting'>, item: NavItem) => {
  const Icon = MOBILE_NAV_CONFIG[surfaceKey].icons[item.key];
  return Icon ? <Icon /> : item.icon;
};

export const ANALYTICS_REPORTS_RANK = [
  'all-reports',
  'project-health',
  'utilization',
  'time-report',
];

export const ANALYTICS_REPORTS_ICONS: Record<string, LucideIcon> = {
  'all-reports': LayoutDashboard,
  'project-health': HeartPulse,
  'planned-vs-actual-tasks': ListChecks,
  'planned-vs-actual-milestones': Flag,
  utilization: Gauge,
  'time-report': Clock,
  'budget-tracking': BadgeDollarSign,
  velocity: TrendingUp,
  'cumulative-flow': ChartNoAxesCombined,
  'time-in-status': Hourglass,
  sla: ShieldCheck,
  'client-dashboard': Share2,
};

export { FileChartColumn as CustomReportIcon } from 'lucide-react';

export const CLASSIC_REPORTS_RANK = ['overview', 'projects', 'members', 'all-tasks'];

export const CLASSIC_REPORTS_ICONS: Record<string, LucideIcon> = {
  overview: LayoutDashboard,
  projects: FolderKanban,
  members: Users,
  'all-tasks': ListChecks,
  'progress-tracking': TrendingUp,
  'project-portfolio': ChartPie,
  'time-sheet-overview': CalendarClock,
  'time-sheet-projects': FolderKanban,
  'time-sheet-members': Users,
  'time-sheet-estimate-vs-actual': ChartNoAxesCombined,
  'time-sheet-logs': FileText,
};
