import { configureStore } from '@reduxjs/toolkit';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SidebarItem from '@/components/sidebar/SidebarItem';
import navPreferencesReducer, {
  setCollapsed,
  setPinnedDefault,
} from '@/features/navigation/navPreferences.slice';
import { useNavPreferences } from '@/features/navigation/useNavPreferences';
import NavRail from './NavRail';

vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => null, isOwnerOrAdmin: () => true }),
}));
vi.mock('@/hooks/useResponsive', () => ({
  useResponsive: () => ({ isMobile: false }),
}));
vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, o?: { defaultValue?: string }) => o?.defaultValue ?? key,
  }),
}));

const makeStore = () =>
  configureStore({
    reducer: {
      navPreferencesReducer,
      themeReducer: (state = { mode: 'light' }) => state,
      projectReducer: (state = { project: null }) => state,
    },
  });

const setup = (store = makeStore()) => {
  const onSelect = vi.fn();
  render(
    <Provider store={store}>
      <MemoryRouter>
        <NavRail
          surfaceKey="home"
          activeKey="my-tasks"
          onSelect={onSelect}
          badges={{ inbox: 120 }}
        />
      </MemoryRouter>
    </Provider>
  );
  return { store, onSelect };
};

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('NavRail', () => {
  it('lists the section pages with the open one marked', () => {
    const { onSelect } = setup();
    expect(screen.getByRole('navigation', { name: 'home' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'My Tasks' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Calendar' }));
    expect(onSelect).toHaveBeenCalledWith('calendar');
  });

  it('shows what is waiting on the icon, and keeps it there once collapsed', () => {
    const { store } = setup();
    const inbox = () => screen.getByRole('button', { name: 'Inbox (120)' });
    expect(within(inbox()).getByText('99+')).toBeInTheDocument();
    expect(within(inbox()).getByText('Inbox')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(within(inbox()).getByText('99+')).toBeInTheDocument();
    expect(within(inbox()).queryByText('Inbox')).toBeNull();
    expect(store.getState().navPreferencesReducer).toMatchObject({
      collapsed: true,
      collapsedIsUserSet: true,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expect(within(inbox()).getByText('Inbox')).toBeInTheDocument();
  });

  it('pins a page as the first one and unpins it', () => {
    const store = makeStore();
    store.dispatch(setPinnedDefault({ surfaceKey: 'home', itemKey: 'inbox' }));
    const { onSelect } = setup(store);
    fireEvent.click(screen.getByRole('button', { name: 'Calendar: Open this page first' }));
    expect(store.getState().navPreferencesReducer.pinnedDefaults.home).toBe('calendar');
    fireEvent.click(screen.getByRole('button', { name: 'Calendar: Stop opening this page first' }));
    expect(store.getState().navPreferencesReducer.pinnedDefaults.home).toBeUndefined();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

it('does not render a page again when its sidebar is toggled', () => {
  const store = makeStore();
  const rendered = vi.fn();
  const Page = () => {
    rendered(useNavPreferences('home').resolved.activeDefaultKey);
    return null;
  };
  render(
    <Provider store={store}>
      <Page />
    </Provider>
  );
  act(() => void store.dispatch(setCollapsed(true)));
  expect(rendered).toHaveBeenCalledTimes(1);
  act(() => void store.dispatch(setPinnedDefault({ surfaceKey: 'home', itemKey: 'todo' })));
  expect(rendered).toHaveBeenLastCalledWith('todo');
});

describe('SidebarItem', () => {
  const renderItem = (item: React.ReactNode) =>
    render(
      <Provider store={makeStore()}>
        <MemoryRouter>{item}</MemoryRouter>
      </Provider>
    );

  it('is a link when it has an address, unless it is not ready yet', () => {
    renderItem(
      <>
        <SidebarItem icon={null} label="Velocity" to="/velocity" />
        <SidebarItem icon={null} label="SLA" to="/sla" tag="Coming soon" disabled />
      </>
    );
    expect(screen.getByRole('link', { name: 'Velocity' })).toHaveAttribute('href', '/velocity');
    expect(screen.getByRole('button', { name: 'SLA (Coming soon)' })).toHaveAttribute(
      'aria-disabled',
      'true'
    );
  });

  it('offers the upgrade when the plan does not include it', () => {
    const onSelect = vi.fn();
    renderItem(
      <SidebarItem icon={null} label="Velocity" lockedLabel="Business" onSelect={onSelect} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Velocity (Business)' }));
    expect(onSelect).toHaveBeenCalledOnce();
  });
});
