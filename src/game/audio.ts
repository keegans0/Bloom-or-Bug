// Chiptune audio engine using Web Audio API — no external assets needed.

type SfxType = "slice" | "bomb" | "combo" | "click" | "lifeLost";

export type Settings = {
  musicVolume: number; // 0..1
  sfxVolume: number; // 0..1
  muted: boolean;
};

const DEFAULT_SETTINGS: Settings = {
  musicVolume: 0.5,
  sfxVolume: 0.7,
  muted: false,
};

// A simple pentatonic melody loop (C major pentatonic) — bright and game-y.
// Each note: [frequency, duration in beats]
const MELODY: [number, number][] = [
  [523.25, 0.5], // C5
  [587.33, 0.5], // D5
  [659.25, 0.5], // E5
  [783.99, 0.5], // G5
  [880.0, 1.0], // A5
  [783.99, 0.5], // G5
  [659.25, 0.5], // E5
  [587.33, 1.0], // D5
  [523.25, 0.5], // C5
  [659.25, 0.5], // E5
  [783.99, 0.5], // G5
  [880.0, 0.5], // A5
  [1046.5, 1.0], // C6
  [880.0, 0.5], // A5
  [783.99, 0.5], // G5
  [659.25, 1.0], // E5
];

// Bass line — roots following the melody phrases
const BASS: [number, number][] = [
  [130.81, 2.0], // C3
  [130.81, 2.0], // C3
  [196.0, 2.0], // G3
  [196.0, 2.0], // G3
  [174.61, 2.0], // F3
  [174.61, 2.0], // F3
  [196.0, 2.0], // G3
  [196.0, 2.0], // G3
];

const BEAT = 0.28; // seconds per beat (tempo)

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private musicTimer: number | null = null;
  private noteIndex = 0;
  private bassIndex = 0;
  private beatCounter = 0;
  private settings: Settings = { ...DEFAULT_SETTINGS };
  private musicPlaying = false;

  constructor() {
    const saved = this.loadSettings();
    if (saved) this.settings = { ...DEFAULT_SETTINGS, ...saved };
  }

  private loadSettings(): Partial<Settings> | null {
    try {
      const raw = localStorage.getItem("bloom-settings");
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  private saveSettings() {
    try {
      localStorage.setItem("bloom-settings", JSON.stringify(this.settings));
    } catch {
      // ignore
    }
  }

  getSettings(): Settings {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<Settings>) {
    this.settings = { ...this.settings, ...patch };
    this.saveSettings();
    this.applyVolumes();
  }

  private applyVolumes() {
    if (!this.ctx || !this.masterGain || !this.musicGain || !this.sfxGain) return;
    const muted = this.settings.muted ? 0 : 1;
    this.masterGain.gain.setTargetAtTime(muted, this.ctx.currentTime, 0.02);
    this.musicGain.gain.setTargetAtTime(this.settings.musicVolume, this.ctx.currentTime, 0.02);
    this.sfxGain.gain.setTargetAtTime(this.settings.sfxVolume, this.ctx.currentTime, 0.02);
  }

  /** Must be called from a user gesture to satisfy autoplay policies. */
  init() {
    if (this.ctx) return;
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();

    this.masterGain = this.ctx.createGain();
    this.musicGain = this.ctx.createGain();
    this.sfxGain = this.ctx.createGain();

    this.musicGain.connect(this.masterGain);
    this.sfxGain.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);

    this.applyVolumes();
  }

  resume() {
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume();
    }
  }

  startMusic() {
    if (!this.ctx || this.musicPlaying) return;
    this.musicPlaying = true;
    this.noteIndex = 0;
    this.bassIndex = 0;
    this.beatCounter = 0;
    this.scheduleNextNote();
  }

  stopMusic() {
    this.musicPlaying = false;
    if (this.musicTimer !== null) {
      clearTimeout(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private scheduleNextNote() {
    if (!this.ctx || !this.musicPlaying) return;

    const [freq, dur] = MELODY[this.noteIndex % MELODY.length];
    this.playTone(freq, dur * BEAT, "square", 0.12, this.musicGain!);

    // Play bass on beat 0 of every 2-beat group
    if (this.beatCounter % 2 === 0) {
      const [bFreq, bDur] = BASS[this.bassIndex % BASS.length];
      this.playTone(bFreq, bDur * BEAT, "triangle", 0.18, this.musicGain!);
      this.bassIndex++;
    }

    // Soft hi-hat-ish tick on offbeats
    if (this.beatCounter % 2 === 1) {
      this.playNoise(0.04, 0.03, this.musicGain!);
    }

    this.noteIndex++;
    this.beatCounter++;

    const nextDelay = dur * BEAT * 1000;
    this.musicTimer = window.setTimeout(() => this.scheduleNextNote(), nextDelay);
  }

  private playTone(
    freq: number,
    dur: number,
    type: OscillatorType,
    vol: number,
    dest: GainNode
  ) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;

    const now = this.ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + dur + 0.05);
  }

  private playNoise(dur: number, vol: number, dest: GainNode) {
    if (!this.ctx) return;
    const bufferSize = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = vol;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 6000;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start();
  }

  playSfx(type: SfxType) {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    switch (type) {
      case "slice": {
        // Quick ascending blip
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "square";
        osc.frequency.setValueAtTime(600, now);
        osc.frequency.exponentialRampToValueAtTime(1400, now + 0.08);
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(now);
        osc.stop(now + 0.12);
        break;
      }
      case "combo": {
        // Bright arpeggio
        const notes = [659.25, 783.99, 880.0, 1046.5];
        notes.forEach((f, i) => {
          const osc = this.ctx!.createOscillator();
          const gain = this.ctx!.createGain();
          osc.type = "square";
          osc.frequency.value = f;
          const t = now + i * 0.05;
          gain.gain.setValueAtTime(0, t);
          gain.gain.linearRampToValueAtTime(0.15, t + 0.01);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
          osc.connect(gain);
          gain.connect(this.sfxGain!);
          osc.start(t);
          osc.stop(t + 0.1);
        });
        break;
      }
      case "bomb":
      case "lifeLost": {
        // Noise burst + low tone
        this.playNoise(0.3, 0.25, this.sfxGain);
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(200, now);
        osc.frequency.exponentialRampToValueAtTime(40, now + 0.3);
        gain.gain.setValueAtTime(0.3, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(now);
        osc.stop(now + 0.35);
        break;
      }
      case "click": {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "square";
        osc.frequency.value = 440;
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(now);
        osc.stop(now + 0.06);
        break;
      }
    }
  }
}
