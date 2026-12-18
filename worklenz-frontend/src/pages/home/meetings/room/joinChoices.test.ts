import { beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_CHOICES, loadJoinChoices, micConstraints, saveJoinChoices } from './joinChoices';

describe('join choices', () => {
  beforeEach(() => localStorage.clear());

  it('starts with mic on, camera off and noise suppression on', () => {
    expect(loadJoinChoices()).toEqual(DEFAULT_CHOICES);
  });

  it('remembers what was picked', () => {
    saveJoinChoices({ ...DEFAULT_CHOICES, camOn: true, audioDeviceId: 'mic-2', noiseSuppression: false });
    expect(loadJoinChoices()).toMatchObject({ camOn: true, audioDeviceId: 'mic-2', noiseSuppression: false });
  });

  it('ignores broken or odd saved values', () => {
    localStorage.setItem('worklenz.meeting.joinChoices', '{"micOn":"yes","camOn":1}');
    expect(loadJoinChoices()).toEqual(DEFAULT_CHOICES);
    localStorage.setItem('worklenz.meeting.joinChoices', 'not json');
    expect(loadJoinChoices()).toEqual(DEFAULT_CHOICES);
  });

  it('builds mic settings with the chosen device and noise suppression', () => {
    expect(micConstraints({ audioDeviceId: '', noiseSuppression: true })).toEqual({
      deviceId: undefined,
      noiseSuppression: true,
      echoCancellation: true,
      autoGainControl: true,
    });
    expect(micConstraints({ audioDeviceId: 'mic-2', noiseSuppression: false }).deviceId).toBe('mic-2');
  });
});
