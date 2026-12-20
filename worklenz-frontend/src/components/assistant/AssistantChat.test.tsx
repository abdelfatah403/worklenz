import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getStatus: vi.fn(), chat: vi.fn() }));

vi.mock('react-i18next', async () => {
  const { mockUseTranslation } = await import('@/test/i18n-mock');
  return { useTranslation: mockUseTranslation };
});
vi.mock('@/api/assistant/assistant.api.service', () => ({ default: api }));
// The test browser has no canvas: the chart is checked in a real browser.
vi.mock('react-chartjs-2', () => ({ Bar: () => <div>chart</div>, Line: () => <div>chart</div>, Doughnut: () => <div>chart</div> }));
vi.mock('@/hooks/useAuth', () => ({ useAuthService: () => ({ getCurrentSession: () => ({ id: 'user-1' }) }) }));

import AssistantChat from './AssistantChat';
import { DAILY_SUMMARY_MARKER, chatLines } from './assistant-conversation';

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  api.getStatus.mockResolvedValue({ enabled: true, reason: null, model: 'claude-sonnet-5-5' });
});

const props = { title: 'Assistant', subtitle: 'Help', welcome: 'Hi', placeholder: 'Ask…', suggestions: [{ text: 'What is overdue?', hint: 'Late work' }] };

describe('AssistantChat', () => {
  it('shows nothing when the assistant is not available', async () => {
    api.getStatus.mockResolvedValue({ enabled: false, reason: 'not_configured', model: null });
    const { container } = render(<AssistantChat mode="home" {...props} />);
    await waitFor(() => expect(api.getStatus).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('writes the summary of the day by itself on Home, once a day', async () => {
    api.chat.mockImplementation(async (request, onEvent) => {
      onEvent({ type: 'done', reply: 'Two tasks are overdue.', pending: null, messages: [...request.messages, { role: 'assistant', content: [{ type: 'text', text: 'Two tasks are overdue.' }] }] });
    });
    const first = render(<AssistantChat mode="home" autoSummary {...props} />);
    expect(await screen.findByText('Two tasks are overdue.')).toBeInTheDocument();
    expect(screen.getByText("Today's summary")).toBeInTheDocument();
    expect(api.chat.mock.calls[0][0].messages[0].content.startsWith(DAILY_SUMMARY_MARKER)).toBe(true);
    first.unmount();

    // Opened again the same day: the summary is kept, not asked again.
    render(<AssistantChat mode="home" autoSummary {...props} />);
    expect(await screen.findByText('Two tasks are overdue.')).toBeInTheDocument();
    expect(api.chat).toHaveBeenCalledTimes(1);
  });

  it('asks the person before a change and sends their decision', async () => {
    const asked = [
      { role: 'user', content: 'Create a task' },
      { role: 'assistant', content: [{ type: 'text', text: 'I will create it.' }, { type: 'tool_use', id: 'w1', name: 'create_task', input: { name: 'Render lobby' } }] },
    ];
    const pending = { results: [], writes: [{ id: 'w1', name: 'create_task', title: 'Create task', input: { name: 'Render lobby' } }] };
    api.chat
      .mockImplementationOnce(async (_request, onEvent) => onEvent({ type: 'done', reply: 'I will create it.', pending, messages: asked }))
      .mockImplementationOnce(async (request, onEvent) =>
        onEvent({ type: 'done', reply: 'Created.', pending: null, messages: [...request.messages, { role: 'assistant', content: [{ type: 'text', text: 'Created.' }] }] })
      );
    render(<AssistantChat mode="home" {...props} />);
    const input = await screen.findByPlaceholderText('Ask…');
    fireEvent.change(input, { target: { value: 'Create a task' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

    expect(await screen.findByText('Make these changes in Worklenz?')).toBeInTheDocument();
    expect(screen.getByText('Render lobby')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Confirm/ }));
    expect(await screen.findByText('Created.')).toBeInTheDocument();
    expect(api.chat.mock.calls[1][0]).toMatchObject({ pending, decisions: { w1: true } });
  });

  it('shows the error and keeps the question', async () => {
    api.chat.mockImplementation(async (_request, onEvent) => onEvent({ type: 'error', message: 'The assistant is busy.' }));
    render(<AssistantChat mode="reports" {...props} />);
    fireEvent.click(await screen.findByText('What is overdue?'));
    expect(await screen.findByText('The assistant is busy.')).toBeInTheDocument();
    expect(screen.getAllByText('What is overdue?').length).toBeGreaterThan(0);
  });

  it('starts again from the question when the stored conversation cannot be used', async () => {
    const day = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    localStorage.setItem(
      `worklenz-assistant:reports:user-1:${day}`,
      JSON.stringify({ messages: [{ role: 'user', content: 'Old' }, { role: 'assistant', content: [{ type: 'text', text: 'Old answer' }] }], pending: null })
    );
    api.chat
      .mockImplementationOnce(async (_request, onEvent) => onEvent({ type: 'error', message: 'Invalid conversation.', code: 'conversation' }))
      .mockImplementationOnce(async (request, onEvent) =>
        onEvent({ type: 'done', reply: 'Fresh answer.', pending: null, messages: [...request.messages, { role: 'assistant', content: [{ type: 'text', text: 'Fresh answer.' }] }] })
      );
    render(<AssistantChat mode="reports" {...props} />);
    const input = await screen.findByPlaceholderText('Ask…');
    fireEvent.change(input, { target: { value: 'New question' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    expect(await screen.findByText('Fresh answer.')).toBeInTheDocument();
    expect(screen.queryByText('Invalid conversation.')).not.toBeInTheDocument();
    expect(api.chat).toHaveBeenCalledTimes(2);
    expect(api.chat.mock.calls[0][0].messages).toHaveLength(3);
    expect(api.chat.mock.calls[1][0].messages).toEqual([{ role: 'user', content: 'New question' }]);
  });

  it('does not loop: a second failure is shown', async () => {
    api.chat.mockImplementation(async (_request, onEvent) => onEvent({ type: 'error', message: 'Invalid conversation.', code: 'conversation' }));
    const day = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    localStorage.setItem(`worklenz-assistant:reports:user-1:${day}`, JSON.stringify({ messages: [{ role: 'user', content: 'Old' }, { role: 'assistant', content: 'x' }], pending: null }));
    render(<AssistantChat mode="reports" {...props} />);
    const input = await screen.findByPlaceholderText('Ask…');
    fireEvent.change(input, { target: { value: 'Q' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    expect(await screen.findByText('Invalid conversation.')).toBeInTheDocument();
    expect(api.chat).toHaveBeenCalledTimes(2);
  });
});

describe('structured answers', () => {
  it('shows the day as three groups, and a report as numbers, a chart and a table with a download', async () => {
    const brief = '```brief\n{"overdue":[{"title":"Render lobby","project":"The Vie","due":"2026-12-15","url":"javascript:alert(1)"}],"today":[],"waiting":[{"title":"Review facade"}],"note":"ابدأ بالـ lobby"}\n```';
    const report =
      '```kpis\n[{"label":"Overdue","value":"6"}]\n```\n\n```chart\n{"type":"bar","title":"By project","labels":["A","B"],"series":[{"name":"Overdue","values":[4,2]}]}\n```\n\n| Project | Overdue |\n|---|---|\n| A | 4 |';
    api.chat.mockImplementation(async (request, onEvent) => {
      const text = request.mode === 'home' ? brief : report;
      onEvent({ type: 'done', reply: text, pending: null, messages: [...request.messages, { role: 'assistant', content: [{ type: 'text', text }] }] });
    });
    render(<AssistantChat mode="home" autoSummary {...props} />);
    expect(await screen.findByText('Render lobby')).toBeInTheDocument();
    // The board: a number for each group, and what an empty group means.
    expect(screen.getByText('Your day')).toBeInTheDocument();
    expect(screen.getAllByText('Overdue').length).toBeGreaterThan(0);
    expect(screen.getByText('A free day')).toBeInTheDocument();
    expect(screen.getByText('ابدأ بالـ lobby')).toBeInTheDocument();
    // The list under it: one row per item, its project and due date.
    expect(screen.getByText('The Vie · 2026-12-15')).toBeInTheDocument();
    expect(screen.getByText('Review facade')).toBeInTheDocument();
    // A link that is not a web address is not made clickable.
    expect(screen.getByText('Render lobby').closest('a')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open' })).toBeNull();

    render(<AssistantChat mode="reports" {...props} />);
    fireEvent.click(await screen.findByText('What is overdue?'));
    expect(await screen.findByText('By project')).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download CSV/ })).toBeInTheDocument();
  });
});

describe('chatLines', () => {
  it('gives an item with a web link an Open button', async () => {
    const brief = '```brief\n{"overdue":[],"today":[],"waiting":[{"title":"Jaddah Projects · 8 comments","detail":"alisabbour","url":"https://voomteam.com/worklenz/projects/1"}]}\n```';
    api.chat.mockImplementation(async (request, onEvent) => {
      onEvent({ type: 'done', reply: brief, pending: null, messages: [...request.messages, { role: 'assistant', content: [{ type: 'text', text: brief }] }] });
    });
    render(<AssistantChat mode="home" autoSummary {...props} />);
    const open = await screen.findByRole('link', { name: 'Open' });
    expect(open.getAttribute('href')).toBe('https://voomteam.com/worklenz/projects/1');
    expect(screen.getByText('Need your reply')).toBeInTheDocument();
    expect(screen.getByText('J')).toBeInTheDocument();
  });

  it('shows the day board when the block is marked json or has small JSON slips', async () => {
    const slips = 'ملخص اليوم:\n\n```json\n{"overdue": [], "today": [], "waiting": [{"title": "Arriva mall-MHD · 8 comments", "detail": "alisabbour\nabubakreid",},],\n"note": "ابدأ بـ Arriva",}\n```';
    api.chat.mockImplementation(async (request, onEvent) => {
      onEvent({ type: 'done', reply: slips, pending: null, messages: [...request.messages, { role: 'assistant', content: [{ type: 'text', text: slips }] }] });
    });
    const { container } = render(<AssistantChat mode="home" autoSummary {...props} />);
    expect(await screen.findByText('Arriva mall-MHD · 8 comments')).toBeInTheDocument();
    expect(screen.getByText('Your day')).toBeInTheDocument();
    expect(container.querySelector('pre')).toBeNull();
    expect(container.querySelector('.assistant-chat__row--board')).not.toBeNull();
  });

  it('keeps ordinary JSON as code', async () => {
    const code = '```json\n{"a": 1,\n "b": 2}\n```';
    api.chat.mockImplementation(async (request, onEvent) => {
      onEvent({ type: 'done', reply: code, pending: null, messages: [...request.messages, { role: 'assistant', content: [{ type: 'text', text: code }] }] });
    });
    const { container } = render(<AssistantChat mode="home" autoSummary {...props} />);
    await waitFor(() => expect(container.querySelector('pre')).not.toBeNull());
    expect(screen.queryByText('Your day')).toBeNull();
  });

  it('changes the height from its bottom edge and remembers it', async () => {
    api.chat.mockImplementation(async (request, onEvent) => {
      onEvent({ type: 'done', reply: 'Hi.', pending: null, messages: [...request.messages, { role: 'assistant', content: [{ type: 'text', text: 'Hi.' }] }] });
    });
    const { container, unmount } = render(<AssistantChat mode="home" autoSummary resizable headerExtra={<span>menu</span>} {...props} />);
    const handle = await screen.findByRole('separator');
    expect(screen.getByText('menu')).toBeInTheDocument();
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    const list = container.querySelector<HTMLElement>('.assistant-chat__list');
    expect(list?.style.height).toBe('460px');
    expect(localStorage.getItem('worklenz-assistant-height:home')).toBe('460');
    unmount();
    const again = render(<AssistantChat mode="home" resizable {...props} />);
    await screen.findByRole('separator');
    expect(again.container.querySelector<HTMLElement>('.assistant-chat__list')?.style.height).toBe('460px');
  });

  it('hides tool calls and results from the person', () => {
    const lines = chatLines([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'get_my_tasks', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: '{}' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Done' }] },
    ]);
    expect(lines).toEqual([{ kind: 'user', text: 'hi', summary: false }, { kind: 'assistant', text: 'Done' }]);
  });
});
