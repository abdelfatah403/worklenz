import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const openTask = vi.hoisted(() => vi.fn());
vi.mock('react-i18next', async () => {
  const { mockUseTranslation } = await import('@/test/i18n-mock');
  return { useTranslation: mockUseTranslation };
});
vi.mock('../home-widgets/useOpenHomeTask', () => ({ useOpenHomeTask: () => openTask }));

import LateTasks from './LateTasks';

const task = (id: string, name: string) => ({ id, name, project_id: `p-${id}`, project_name: 'The Vie', end_date: '2026-12-15' });

beforeEach(() => vi.clearAllMocks());

describe('LateTasks', () => {
  it('opens the one late task straight away, without opening the card', () => {
    const card = vi.fn();
    render(
      <div onClick={card}>
        <LateTasks tasks={[task('t1', 'Render lobby')]} count={1}>
          <b>1</b> late
        </LateTasks>
      </div>
    );
    fireEvent.click(screen.getByRole('button'));
    expect(openTask).toHaveBeenCalledWith('t1', 'p-t1');
    expect(card).not.toHaveBeenCalled();
  });

  it('lists several late tasks and opens the one picked', async () => {
    render(
      <LateTasks tasks={[task('t1', 'Render lobby'), task('t2', 'Facade')]} count={3}>
        <b>3</b> late
      </LateTasks>
    );
    fireEvent.click(screen.getByRole('button'));
    fireEvent.click(await screen.findByText('Facade'));
    expect(openTask).toHaveBeenCalledWith('t2', 'p-t2');
    expect(screen.getByText('+1 more')).toBeInTheDocument();
  });

  it('is plain text when there is nothing late to open', () => {
    render(<LateTasks tasks={[]} count={0}>0 late</LateTasks>);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
