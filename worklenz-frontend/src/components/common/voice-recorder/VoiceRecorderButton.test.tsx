import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { VoiceRecorderButton } from './VoiceRecorderButton';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, string>) => opts?.defaultValue ?? key,
  }),
}));

const errorSpy = vi.fn();
vi.mock('@/shared/antd-imports', async importOriginal => {
  const actual = await importOriginal<typeof import('@/shared/antd-imports')>();
  return { ...actual, message: { ...actual.message, error: (text: string) => errorSpy(text), info: vi.fn() } };
});

const stopTrack = vi.fn();
let recorders: FakeRecorder[] = [];

class FakeRecorder {
  static isTypeSupported = (type: string) => type.startsWith('audio/webm');
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(_stream: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? '';
    recorders.push(this);
  }
  start() {
    this.state = 'recording';
  }
  pause() {
    this.state = 'paused';
  }
  resume() {
    this.state = 'recording';
  }
  requestData() {
    this.ondataavailable?.({ data: new Blob(['voice-bytes'], { type: 'audio/webm' }) });
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['voice-bytes'], { type: 'audio/webm' }) });
    this.onstop?.();
  }
}

const setMicrophone = (getUserMedia: () => Promise<unknown>) =>
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });

describe('VoiceRecorderButton', () => {
  beforeEach(() => {
    recorders = [];
    errorSpy.mockReset();
    stopTrack.mockReset();
    vi.stubGlobal('MediaRecorder', FakeRecorder);
    setMicrophone(() => Promise.resolve({ getTracks: () => [{ stop: stopTrack }] }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('records and hands back an audio file, then releases the microphone', async () => {
    const onRecorded = vi.fn();
    render(<VoiceRecorderButton onRecorded={onRecorded} />);

    fireEvent.click(screen.getByRole('button', { name: 'Record a voice message' }));
    const done = await screen.findByRole('button', { name: 'Finish recording' });
    expect(screen.getByRole('timer').textContent).toBe('0:00');
    expect(recorders[0].mimeType).toBe('audio/webm;codecs=opus');

    act(() => {
      fireEvent.click(done);
    });

    await waitFor(() => expect(onRecorded).toHaveBeenCalledTimes(1));
    const file: File = onRecorded.mock.calls[0][0];
    expect(file.type).toBe('audio/webm');
    expect(file.name).toMatch(/^voice-message-\d{8}-\d{6}\.webm$/);
    expect(file.size).toBeGreaterThan(0);
    expect(stopTrack).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Record a voice message' })).toBeTruthy();
  });

  it('plays the recording back while paused, then carries on', async () => {
    const createObjectURL = vi.fn(() => 'blob:preview');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const { container } = render(<VoiceRecorderButton onRecorded={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Record a voice message' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pause recording' }));

    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(container.querySelector('audio')?.getAttribute('src')).toBe('blob:preview');

    fireEvent.click(screen.getByRole('button', { name: 'Resume recording' }));
    expect(recorders[0].state).toBe('recording');
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview');
  });

  it('discards the recording when cancelled', async () => {
    const onRecorded = vi.fn();
    render(<VoiceRecorderButton onRecorded={onRecorded} />);

    fireEvent.click(screen.getByRole('button', { name: 'Record a voice message' }));
    const discard = await screen.findByRole('button', { name: 'Discard recording' });
    act(() => {
      fireEvent.click(discard);
    });
    await screen.findByRole('button', { name: 'Record a voice message' });

    expect(onRecorded).not.toHaveBeenCalled();
    expect(stopTrack).toHaveBeenCalled();
  });

  it('explains when the microphone is blocked', async () => {
    setMicrophone(() => Promise.reject(new DOMException('blocked', 'NotAllowedError')));
    const onRecorded = vi.fn();
    render(<VoiceRecorderButton onRecorded={onRecorded} />);

    fireEvent.click(screen.getByRole('button', { name: 'Record a voice message' }));

    await waitFor(() =>
      expect(errorSpy).toHaveBeenCalledWith(
        'Microphone access was blocked. Allow the microphone for this site and try again.'
      )
    );
    expect(onRecorded).not.toHaveBeenCalled();
  });

  it('explains when the browser cannot record', async () => {
    vi.stubGlobal('MediaRecorder', undefined);
    render(<VoiceRecorderButton onRecorded={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Record a voice message' }));

    await waitFor(() =>
      expect(errorSpy).toHaveBeenCalledWith('Voice recording is not supported in this browser.')
    );
  });
});
