/** What someone picked on the pre-join screen; remembered for their next call on this browser. */
export interface JoinChoices {
  micOn: boolean;
  camOn: boolean;
  audioDeviceId: string;
  videoDeviceId: string;
  outputDeviceId: string;
  noiseSuppression: boolean;
  /** Blur the room behind you (camera only). */
  blur: boolean;
  /** Show my own camera like a mirror (only on my screen). */
  mirror: boolean;
  /** A soft chime when someone knocks or joins. */
  chime: boolean;
}

const KEY = 'worklenz.meeting.joinChoices';

export const DEFAULT_CHOICES: JoinChoices = {
  micOn: true,
  camOn: false,
  audioDeviceId: '',
  videoDeviceId: '',
  outputDeviceId: '',
  noiseSuppression: true,
  blur: false,
  mirror: true,
  chime: true,
};

export function loadJoinChoices(): JoinChoices {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_CHOICES };
    const parsed = JSON.parse(raw) as Partial<JoinChoices>;
    return {
      micOn: typeof parsed.micOn === 'boolean' ? parsed.micOn : DEFAULT_CHOICES.micOn,
      camOn: typeof parsed.camOn === 'boolean' ? parsed.camOn : DEFAULT_CHOICES.camOn,
      audioDeviceId: typeof parsed.audioDeviceId === 'string' ? parsed.audioDeviceId : '',
      videoDeviceId: typeof parsed.videoDeviceId === 'string' ? parsed.videoDeviceId : '',
      outputDeviceId: typeof parsed.outputDeviceId === 'string' ? parsed.outputDeviceId : '',
      noiseSuppression: typeof parsed.noiseSuppression === 'boolean' ? parsed.noiseSuppression : true,
      blur: typeof parsed.blur === 'boolean' ? parsed.blur : false,
      mirror: typeof parsed.mirror === 'boolean' ? parsed.mirror : true,
      chime: typeof parsed.chime === 'boolean' ? parsed.chime : true,
    };
  } catch {
    return { ...DEFAULT_CHOICES };
  }
}

export function saveJoinChoices(choices: JoinChoices): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(choices));
  } catch {
    // private mode: just not remembered
  }
}

/** Browser audio processing for the microphone; noise suppression is the user's switch. */
export const micConstraints = (choices: Pick<JoinChoices, 'audioDeviceId' | 'noiseSuppression'>) => ({
  deviceId: choices.audioDeviceId || undefined,
  noiseSuppression: choices.noiseSuppression,
  echoCancellation: true,
  autoGainControl: true,
});

/** Change a few saved choices without touching the rest. */
export function patchJoinChoices(patch: Partial<JoinChoices>): JoinChoices {
  const next = { ...loadJoinChoices(), ...patch };
  saveJoinChoices(next);
  return next;
}
