import React from 'react';
import dayjs from 'dayjs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigProvider, theme } from 'antd';

import type { Task } from '@/types/task-management.types';
import { DatePickerColumn } from './DatePickerColumn';

const emit = vi.fn();
const messageError = vi.fn();

vi.mock('@/shared/antd-imports', async () => {
  const antd = await import('antd');
  return {
    ...antd,
    ...(await import('@ant-design/icons')),
    dayjs: (await import('dayjs')).default,
    message: { ...antd.message, error: (...args: unknown[]) => messageError(...args) },
    taskManagementAntdConfig: { datePickerDefaults: { format: 'MMM DD, YYYY', size: 'small' } },
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
  }),
}));

vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: { emit }, connected: true }),
}));

const today = dayjs().startOf('day');
const day = (offset: number) => today.add(offset, 'day');
const iso = (value: dayjs.Dayjs) => value.format('YYYY-MM-DD');

interface RenderOptions {
  field?: 'dueDate' | 'startDate';
  dueDate?: dayjs.Dayjs;
  startDate?: dayjs.Dayjs;
  status?: string;
  open?: boolean;
}

const renderColumn = ({ field = 'dueDate', dueDate, startDate, status = 'todo', open = false }: RenderOptions) => {
  const task = {
    id: 'task-1',
    status,
    dueDate: dueDate ? iso(dueDate) : undefined,
    startDate: startDate ? iso(startDate) : undefined,
  } as Task;
  const value = field === 'dueDate' ? dueDate : startDate;
  return render(
    <ConfigProvider theme={{ algorithm: theme.defaultAlgorithm }}>
      <DatePickerColumn
        width="140px"
        task={task}
        field={field}
        formattedDate={value ? value.format('MMM DD, YYYY') : null}
        dateValue={value}
        isDarkMode={false}
        activeDatePicker={open ? field : null}
        onActiveDatePickerChange={vi.fn()}
      />
    </ConfigProvider>
  );
};

/** The calendar cell of a given day in the open picker panel. */
const cellOf = (value: dayjs.Dayjs) =>
  document.querySelector(`td.ant-picker-cell[title="${iso(value)}"]`) as HTMLElement | null;

beforeEach(() => {
  emit.mockClear();
  messageError.mockClear();
});
afterEach(cleanup);

describe('task list date cell', () => {
  it('labels the empty deadline cell "Set deadline"', () => {
    renderColumn({});
    expect(screen.getByText('Set deadline')).toBeInTheDocument();
    cleanup();
    renderColumn({ field: 'startDate' });
    expect(screen.getByText('Set start date')).toBeInTheDocument();
  });

  it('shows the deadline in its state colours and leaves the start date neutral', () => {
    const states: Array<[RenderOptions, string]> = [
      [{ dueDate: day(5) }, 'normal'],
      [{ dueDate: day(0) }, 'today'],
      [{ dueDate: day(-3) }, 'overdue'],
      [{ dueDate: day(-3), status: 'done' }, 'done'],
    ];
    for (const [options, state] of states) {
      const { container } = renderColumn(options);
      expect(container.querySelector('[data-deadline-state]')).toHaveAttribute('data-deadline-state', state);
      cleanup();
    }

    const { container } = renderColumn({ field: 'startDate', startDate: day(-3) });
    expect(container.querySelector('[data-deadline-state]')).toBeNull();
    expect(screen.getByText(day(-3).format('MMM DD, YYYY'))).toBeInTheDocument();
  });

  for (const field of ['dueDate', 'startDate'] as const) {
    it(`disables every day before today in the ${field} picker and keeps today selectable`, () => {
      renderColumn({ field, open: true });

      const todayCell = cellOf(day(0));
      expect(todayCell).not.toBeNull();
      expect(todayCell).not.toHaveClass('ant-picker-cell-disabled');

      // Yesterday is rendered in the same month panel except on the 1st of a month whose panel starts on it.
      const yesterdayCell = cellOf(day(-1));
      if (yesterdayCell) expect(yesterdayCell).toHaveClass('ant-picker-cell-disabled');

      const disabledDays = Array.from(document.querySelectorAll('td.ant-picker-cell-disabled')).map(cell =>
        cell.getAttribute('title')
      );
      expect(disabledDays.every(title => !!title && title < iso(day(0)))).toBe(true);
      const enabledDays = Array.from(document.querySelectorAll('td.ant-picker-cell:not(.ant-picker-cell-disabled)')).map(
        cell => cell.getAttribute('title')
      );
      expect(enabledDays.every(title => !!title && title >= iso(day(0)))).toBe(true);

      if (yesterdayCell) {
        fireEvent.click(yesterdayCell);
        expect(emit).not.toHaveBeenCalled();
      }

      fireEvent.click(todayCell as HTMLElement);
      expect(emit).toHaveBeenCalledTimes(1);
      const payload = JSON.parse(emit.mock.calls[0][1] as string);
      expect(payload[field === 'dueDate' ? 'end_date' : 'start_date']).toBe(iso(day(0)));
    });
  }

  it('still applies deadline >= start date on top of the past-date rule', () => {
    renderColumn({ field: 'dueDate', startDate: day(2), open: true });
    const beforeStart = cellOf(day(1));
    if (beforeStart) expect(beforeStart).toHaveClass('ant-picker-cell-disabled');
    const onStart = cellOf(day(2));
    if (onStart) expect(onStart).not.toHaveClass('ant-picker-cell-disabled');
  });

  it('lets a task that already has a past deadline be cleared', () => {
    renderColumn({ field: 'dueDate', dueDate: day(-10), open: true });
    fireEvent.mouseDown(screen.getByTitle('Clear deadline'));
    expect(messageError).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledTimes(1);
    expect(JSON.parse(emit.mock.calls[0][1] as string).end_date).toBeNull();
  });
});
