import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ISUBSCRIPTION_TYPE } from '@/shared/constants';
import type { ILocalSession } from '@/types/auth/local-session.types';
import GlobalSearchButton from './global-search/GlobalSearchButton';
import { formatElapsed } from './timers/RunningClock';
import { getTrialDaysLeft } from './trial-badge/getTrialDaysLeft';

vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, o?: { defaultValue?: string }) => o?.defaultValue ?? key,
  }),
}));
vi.mock('@/hooks/useTooltipTheme', () => ({ useTooltipTheme: () => ({ tooltipProps: {} }) }));
vi.mock('@/api/projects/projects.api.service', () => ({ projectsApiService: {} }));
vi.mock('@/api/clients/clients.api.service', () => ({ clientsApiService: {} }));
vi.mock('@/api/team-members/teamMembers.api.service', () => ({ teamMembersApiService: {} }));
vi.mock('@/api/tasks/tasks.api.service', () => ({ tasksApiService: {} }));

afterEach(cleanup);

describe('formatElapsed', () => {
  const start = '2026-01-01T10:00:00.000Z';
  const after = (seconds: number) => new Date(start).getTime() + seconds * 1000;

  it('shows hours, minutes and seconds', () => {
    expect(formatElapsed(start, after(8))).toBe('0:00:08');
    expect(formatElapsed(start, after(5048))).toBe('1:24:08');
    expect(formatElapsed(start, after(90000))).toBe('25:00:00');
  });

  it('stays at zero when the server clock is ahead, or the time is unknown', () => {
    expect(formatElapsed(start, after(-5))).toBe('0:00:00');
    expect(formatElapsed('', after(0))).toBe('0:00:00');
  });
});

describe('getTrialDaysLeft', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-10T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const session = (date: string | undefined, type: string = ISUBSCRIPTION_TYPE.TRIAL) =>
    ({ subscription_type: type, trial_expire_date: date }) as unknown as ILocalSession;

  it('counts the days of a running trial only', () => {
    expect(getTrialDaysLeft(session('2026-01-22T00:00:00Z'))).toBe(12);
    expect(getTrialDaysLeft(session('2026-01-10T00:00:00Z'))).toBe(0);
    expect(getTrialDaysLeft(session('2026-01-08T00:00:00Z'))).toBeNull();
    expect(getTrialDaysLeft(session(undefined))).toBeNull();
    expect(getTrialDaysLeft(session('2026-01-22T00:00:00Z', ISUBSCRIPTION_TYPE.FREE))).toBeNull();
    expect(getTrialDaysLeft(null)).toBeNull();
  });
});

describe('search shortcut', () => {
  const pressCtrlK = (target: Element = document.body) =>
    fireEvent.keyDown(target, { key: 'k', ctrlKey: true });
  const renderSearch = (asField: boolean) =>
    render(
      <MemoryRouter>
        <GlobalSearchButton asField={asField} />
      </MemoryRouter>
    );

  it('opens the search on desktop', () => {
    renderSearch(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    pressCtrlK();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('leaves the keys alone on phones and inside a text editor', () => {
    renderSearch(false);
    pressCtrlK();
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();

    renderSearch(true);
    const editor = document.createElement('div');
    // jsdom doesn't derive it from the contenteditable attribute
    Object.defineProperty(editor, 'isContentEditable', { value: true });
    document.body.append(editor);
    pressCtrlK(editor);
    expect(screen.queryByRole('dialog')).toBeNull();
    editor.remove();
  });
});
