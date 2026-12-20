import type { SurfaceType } from './types';

export class HorrorAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private droneGain: GainNode | null = null;
  private droneOsc: OscillatorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private thunderTimers: number[] = [];
  private singSubA: OscillatorNode | null = null;
  private singSubB: OscillatorNode | null = null;
  private singChoir: OscillatorNode | null = null;
  private singChoirB: OscillatorNode | null = null;
  private singWindSrc: AudioBufferSourceNode | null = null;
  private singWindBp: BiquadFilterNode | null = null;
  private singGain: GainNode | null = null;
  private singFilter: BiquadFilterNode | null = null;
  private castOsc: OscillatorNode | null = null;
  private castOsc2: OscillatorNode | null = null;
  private castGain: GainNode | null = null;
  private crossGain: GainNode | null = null;
  private crossOscA: OscillatorNode | null = null;
  private crossOscB: OscillatorNode | null = null;
  private crossOscC: OscillatorNode | null = null;
  private crossFilter: BiquadFilterNode | null = null;
  private muted = false;
  private paused = false;
  private unlocked = false;

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    if (typeof navigator !== 'undefined' && 'userActivation' in navigator && !navigator.userActivation.hasBeenActive) {
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;
      this.masterGain.connect(this.ctx.destination);

      // Generate reusable 2.5s brown/pink-ish noise buffer
      const sr = this.ctx.sampleRate;
      const len = Math.floor(sr * 2.5);
      this.noiseBuffer = this.ctx.createBuffer(1, len, sr);
      const out = this.noiseBuffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.06 * white) / 1.06;
        out[i] = (lastOut * 2.4 + white * 0.35) * 0.5;
      }

      // Continuous rain & wind ambience
      const rainSrc = this.ctx.createBufferSource();
      rainSrc.buffer = this.noiseBuffer;
      rainSrc.loop = true;
      this.rainFilter = this.ctx.createBiquadFilter();
      this.rainFilter.type = 'bandpass';
      this.rainFilter.frequency.value = 1400;
      this.rainFilter.Q.value = 0.6;
      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = 0.14;
      rainSrc.connect(this.rainFilter).connect(this.rainGain).connect(this.masterGain);
      rainSrc.start();

      // Slow howling wind LFO
      const windSrc = this.ctx.createBufferSource();
      windSrc.buffer = this.noiseBuffer;
      windSrc.loop = true;
      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 260;
      this.windFilter.Q.value = 4.2;
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = 0.09;
      const lfoGain = this.ctx.createGain();
      lfoGain.gain.value = 140;
      lfo.connect(lfoGain).connect(this.windFilter.frequency);
      lfo.start();
      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0.16;
      windSrc.connect(this.windFilter).connect(this.windGain).connect(this.masterGain);
      windSrc.start();

      // Tension sub-drone responding to enemy proximity
      this.droneOsc = this.ctx.createOscillator();
      this.droneOsc.type = 'sawtooth';
      this.droneOsc.frequency.value = 46;
      const droneLp = this.ctx.createBiquadFilter();
      droneLp.type = 'lowpass';
      droneLp.frequency.value = 120;
      this.droneGain = this.ctx.createGain();
      this.droneGain.gain.value = 0.015;
      this.droneOsc.connect(droneLp).connect(this.droneGain).connect(this.masterGain);
      this.droneOsc.start();

      this.unlocked = true;
    } catch {
      // Ignore audio failures in restricted browsers
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted || this.paused ? 0 : 0.72, this.ctx.currentTime, 0.06);
    }
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (!this.ctx || !this.masterGain) return;
    const target = paused || this.muted ? 0 : 0.72;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
  }

  /** Modulates continuous procedural rain & wind beds smoothly from dynamic weather state (0..1 normalized). */
  public setWeatherAmbience(
    rainLevel: number,
    windLevel: number,
    gustLevel = 0.2,
    canopyDensity = 0.35,
    isHighRidge = false
  ): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const r = Math.max(0, Math.min(1, rainLevel));
    const w = Math.max(0, Math.min(1, windLevel));
    const g = Math.max(0, Math.min(1, gustLevel));
    const canopyAtten = 1 - Math.max(0, Math.min(1, canopyDensity)) * 0.36;
    const ridgeBoost = isHighRidge ? 1.38 : 1.0;
    if (this.rainGain) {
      this.rainGain.gain.setTargetAtTime(r * 0.22 * canopyAtten, now, 0.25);
    }
    if (this.rainFilter) {
      this.rainFilter.frequency.setTargetAtTime(680 + r * 920 * canopyAtten, now, 0.25);
    }
    if (this.windGain) {
      this.windGain.gain.setTargetAtTime((0.02 + w * 0.16 + g * 0.06) * ridgeBoost, now, 0.3);
    }
    if (this.windFilter) {
      this.windFilter.frequency.setTargetAtTime((190 + w * 220 + g * 120) * (isHighRidge ? 1.25 : 1.0), now, 0.3);
    }
  }

  /** Schedules thunder clap using physical speed of sound (distance / 343 m/s). */
  public onLightningStrike(distanceMeters: number, intensity = 1.0): void {
    const safeDist = Math.max(20, Math.min(1500, distanceMeters));
    const delayMs = (safeDist / 343.0) * 1000.0;
    const gainScale = Math.max(0.22, Math.min(1.0, (1.0 - safeDist / 1200) * Math.max(0.4, intensity)));
    const id = window.setTimeout(() => {
      const idx = this.thunderTimers.indexOf(id);
      if (idx >= 0) this.thunderTimers.splice(idx, 1);
      if (!this.paused && !this.muted) {
        this.playThunder(gainScale);
      }
    }, delayMs);
    this.thunderTimers.push(id);
  }

  public setThreat(threat: number): void {
    if (!this.ctx || !this.droneGain || !this.droneOsc) return;
    const now = this.ctx.currentTime;
    const t = Math.max(0, Math.min(1, threat));
    this.droneGain.gain.setTargetAtTime(0.015 + t * 0.11, now, 0.18);
    this.droneOsc.frequency.setTargetAtTime(46 + t * 18, now, 0.2);
  }

  public playFootstep(surface: SurfaceType, sprinting: boolean, crouching: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    const pitchVar = 0.9 + Math.random() * 0.2;
    const vol = crouching ? 0.04 : sprinting ? 0.22 : 0.12;

    if (surface === 'puddle') {
      filter.type = 'bandpass';
      filter.frequency.value = 1800 * pitchVar;
      filter.Q.value = 1.4;
      gain.gain.setValueAtTime(vol * 1.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    } else if (surface === 'wood') {
      filter.type = 'lowpass';
      filter.frequency.value = 340 * pitchVar;
      gain.gain.setValueAtTime(vol * 1.25, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    } else if (surface === 'stone') {
      filter.type = 'bandpass';
      filter.frequency.value = 920 * pitchVar;
      filter.Q.value = 2.0;
      gain.gain.setValueAtTime(vol * 0.95, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    } else if (surface === 'gravel') {
      filter.type = 'highpass';
      filter.frequency.value = 1100 * pitchVar;
      gain.gain.setValueAtTime(vol * 0.85, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    } else {
      filter.type = 'lowpass';
      filter.frequency.value = 480 * pitchVar;
      gain.gain.setValueAtTime(vol * 0.9, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    }

    src.connect(filter).connect(gain).connect(this.masterGain);
    src.start(now, Math.random() * 1.2, 0.16);
  }

  public playFlashlightClick(on: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(on ? 1500 : 1120, now);
    osc.frequency.exponentialRampToValueAtTime(on ? 480 : 320, now + 0.035);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  public playThunder(gainScale = 1.0): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(240 + 140 * gainScale, now);
    lp.frequency.exponentialRampToValueAtTime(58, now + 2.4);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.58 * Math.max(0.15, Math.min(1.2, gainScale)), now + 0.11);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 2.45);
    src.connect(lp).connect(gain).connect(this.masterGain);
    src.start(now, 0, 2.5);
  }

  public playHeartbeat(intensity = 0.6): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const beat = (offset: number, vol: number, freq: number) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      osc.frequency.exponentialRampToValueAtTime(28, now + offset + 0.14);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(vol * intensity, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.16);
      osc.connect(g).connect(this.masterGain!);
      osc.start(now + offset);
      osc.stop(now + offset + 0.18);
    };
    beat(0, 0.38, 68);
    beat(0.18, 0.24, 56);
  }

  public playPickup(kind: 'fuse' | 'battery'): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const freqs = kind === 'fuse' ? [392, 587, 784] : [440, 660];
    freqs.forEach((f, i) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + i * 0.08);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.14, now + i * 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.28);
      osc.connect(g).connect(this.masterGain!);
      osc.start(now + i * 0.08);
      osc.stop(now + i * 0.08 + 0.3);
    });
  }

  public playTelegraph(kind: 'stalker' | 'hound' | 'sentinel'): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    if (kind === 'sentinel') {
      // Distant dread chapel bell toll
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(164, now);
      const osc2 = this.ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(311, now);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.26, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.4);
      osc.connect(g).connect(this.masterGain);
      osc2.connect(g).connect(this.masterGain);
      osc.start(now);
      osc2.start(now);
      osc.stop(now + 1.45);
      osc2.stop(now + 1.45);
      return;
    }

    const osc = this.ctx.createOscillator();
    osc.type = kind === 'stalker' ? 'sawtooth' : 'square';
    const startF = kind === 'stalker' ? 280 : 190;
    const endF = kind === 'stalker' ? 620 : 95;
    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(endF, now + 0.42);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = kind === 'stalker' ? 780 : 420;
    filter.Q.value = 3;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    osc.connect(filter).connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.58);
  }

  public playDamage(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.28);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.36);

    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.32, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    n.connect(ng).connect(this.masterGain);
    n.start(now, 0, 0.25);
  }

  public playVictory(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [261.6, 329.6, 392.0, 523.25];
    notes.forEach((f, i) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + i * 0.14);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.18, now + i * 0.14);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.9);
      osc.connect(g).connect(this.masterGain!);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.95);
    });
  }

  public playTrapSnap(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    // Heavy metallic jaw clang
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'square';
    osc1.frequency.setValueAtTime(640, now);
    osc1.frequency.exponentialRampToValueAtTime(92, now + 0.14);
    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(1180, now);
    osc2.frequency.exponentialRampToValueAtTime(210, now + 0.09);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 980;
    bp.Q.value = 2.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.42, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc1.connect(bp);
    osc2.connect(bp);
    bp.connect(g).connect(this.masterGain);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.26);
    osc2.stop(now + 0.2);

    // Crisp transient crunch/snap
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1200;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.36, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    src.connect(hp).connect(ng).connect(this.masterGain);
    src.start(now, 0, 0.16);
  }

  public playTrapDisarm(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [520, 310].forEach((f, i) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + i * 0.09);
      osc.frequency.exponentialRampToValueAtTime(f * 0.55, now + i * 0.09 + 0.08);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.16, now + i * 0.09);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.1);
      osc.connect(g).connect(this.masterGain!);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.11);
    });
  }

  public updateCataclysmCharge(charge01: number, tier: number, active: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) {
      if (this.castGain && this.ctx) {
        this.castGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      }
      return;
    }
    const now = this.ctx.currentTime;
    if (!active) {
      if (this.castGain) {
        this.castGain.gain.setTargetAtTime(0, now, 0.14);
      }
      return;
    }
    if (!this.castGain) {
      this.castGain = this.ctx.createGain();
      this.castGain.gain.value = 0;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 680;
      this.castOsc = this.ctx.createOscillator();
      this.castOsc.type = 'sawtooth';
      this.castOsc.frequency.value = 52;
      this.castOsc2 = this.ctx.createOscillator();
      this.castOsc2.type = 'triangle';
      this.castOsc2.frequency.value = 104;
      this.castOsc.connect(lp);
      this.castOsc2.connect(lp);
      lp.connect(this.castGain).connect(this.masterGain);
      this.castOsc.start();
      this.castOsc2.start();
    }
    const c = Math.max(0, Math.min(1, charge01));
    const baseHz = 48 + c * 74 + tier * 8;
    this.castOsc?.frequency.setTargetAtTime(baseHz, now, 0.06);
    this.castOsc2?.frequency.setTargetAtTime(baseHz * 1.99, now, 0.06);
    this.castGain.gain.setTargetAtTime(0.08 + c * 0.22, now, 0.06);
  }

  public playMeteorWhoosh(tier: number, durationSec: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const dur = Math.max(0.6, durationSec + 0.2);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.6;
    bp.frequency.setValueAtTime(1400 + tier * 160, now);
    bp.frequency.exponentialRampToValueAtTime(160, now + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.02, now);
    g.gain.linearRampToValueAtTime(0.32 + tier * 0.06, now + dur * 0.85);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur + 0.12);
    src.connect(bp).connect(g).connect(this.masterGain);
    src.start(now);
    src.stop(now + dur + 0.16);
  }

  public playCataclysmImpact(tier: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const power = 0.65 + tier * 0.16;

    // 1. Massive sub-bass seismic shock punch
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115 + tier * 8, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.95 + tier * 0.18);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(Math.min(0.95, 0.58 * power), now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 1.45 + tier * 0.25);
    sub.connect(subG).connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 1.8 + tier * 0.25);

    // 2. Layered roaring explosion blast (low-passed + crackling high)
    const blast = this.ctx.createBufferSource();
    blast.buffer = this.noiseBuffer;
    blast.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1850 + tier * 320, now);
    lp.frequency.exponentialRampToValueAtTime(110, now + 2.8 + tier * 0.45);
    const bG = this.ctx.createGain();
    bG.gain.setValueAtTime(Math.min(0.92, 0.52 * power), now);
    bG.gain.exponentialRampToValueAtTime(0.001, now + 3.2 + tier * 0.55);
    blast.connect(lp).connect(bG).connect(this.masterGain);
    blast.start(now);
    blast.stop(now + 3.5 + tier * 0.55);

    // 3. Delayed tumbling wood splinter / rock collapse debris echoes
    for (let i = 0; i < 3 + Math.min(3, tier); i++) {
      const delay = 0.22 + i * 0.19 + Math.random() * 0.14;
      const ds = this.ctx.createBufferSource();
      ds.buffer = this.noiseBuffer;
      const dbp = this.ctx.createBiquadFilter();
      dbp.type = 'bandpass';
      dbp.frequency.value = 320 + Math.random() * 1100;
      dbp.Q.value = 2.4;
      const dg = this.ctx.createGain();
      dg.gain.setValueAtTime(0.001, now + delay);
      dg.gain.linearRampToValueAtTime(0.18 + Math.random() * 0.12, now + delay + 0.04);
      dg.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.42);
      ds.connect(dbp).connect(dg).connect(this.masterGain);
      ds.start(now + delay);
      ds.stop(now + delay + 0.48);
    }
  }

  /**
   * Stage 1 (t = 0.00s, instantaneous with light):
   * Brief eerie thermal flash pop + muffled seismic ground rumble + air-suck hush
   * so the delayed supersonic shockwave arrival hits twice as hard!
   */
  public playCataclysmFlashImpact(tier: number, distance: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const distAtt = Math.max(0.28, Math.min(1.0, 1.0 - distance / 135));
    const power = (0.62 + tier * 0.14) * distAtt;

    // Ground-coupled deep seismic thump (travels faster through rock than air!)
    const seismic = this.ctx.createOscillator();
    seismic.type = 'sine';
    seismic.frequency.setValueAtTime(68 + tier * 5, now);
    seismic.frequency.exponentialRampToValueAtTime(22, now + 0.72 + tier * 0.16);
    const sG = this.ctx.createGain();
    sG.gain.setValueAtTime(Math.min(0.85, 0.50 * power), now);
    sG.gain.exponentialRampToValueAtTime(0.001, now + 0.95 + tier * 0.2);
    seismic.connect(sG).connect(this.masterGain);
    seismic.start(now);
    seismic.stop(now + 1.2 + tier * 0.22);

    // Subtle distant muffled air-crack when impact is right beside you
    const hiss = this.ctx.createBufferSource();
    hiss.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(620 + distAtt * 750, now);
    lp.frequency.exponentialRampToValueAtTime(140, now + 0.85);
    const hG = this.ctx.createGain();
    hG.gain.setValueAtTime(0.001, now);
    hG.gain.linearRampToValueAtTime(Math.min(0.55, 0.28 * power), now + 0.025);
    hG.gain.exponentialRampToValueAtTime(0.001, now + 0.92);
    hiss.connect(lp).connect(hG).connect(this.masterGain);
    hiss.start(now);
    hiss.stop(now + 1.0);
  }

  /**
   * Stage 2 (exact millisecond the visible Mach shockwave front crosses the player!):
   * Supersonic whip-crack + chest-crushing sub-bass boom + gale-force wind burst
   * + faint high-frequency ear-pressure ring + distant debris echoes.
   */
  public playShockwaveArrival(tier: number, strength: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const p = Math.max(0.25, Math.min(1.15, strength * (0.72 + tier * 0.11)));

    // 1. Massive chest-crushing sub-bass overpressure wave
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(132 + tier * 9, now);
    sub.frequency.exponentialRampToValueAtTime(19, now + 1.15 + tier * 0.22);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(Math.min(1.0, 0.78 * p), now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 1.65 + tier * 0.30);
    sub.connect(subG).connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 2.0 + tier * 0.30);

    // 2. Razor-sharp supersonic whip-crack transient at front edge
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2400 + tier * 240, now);
    hp.frequency.exponentialRampToValueAtTime(340, now + 0.19);
    hp.Q.value = 0.8;
    const cG = this.ctx.createGain();
    cG.gain.setValueAtTime(Math.min(0.95, 0.72 * p), now);
    cG.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    crack.connect(hp).connect(cG).connect(this.masterGain);
    crack.start(now);
    crack.stop(now + 0.26);

    // 3. Gale-force rushing blast wind roar sweeping past the ears
    const wind = this.ctx.createBufferSource();
    wind.buffer = this.noiseBuffer;
    wind.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2200 + tier * 360, now);
    lp.frequency.exponentialRampToValueAtTime(95, now + 2.6 + tier * 0.55);
    const wG = this.ctx.createGain();
    wG.gain.setValueAtTime(0.001, now);
    wG.gain.linearRampToValueAtTime(Math.min(0.88, 0.56 * p), now + 0.04);
    wG.gain.exponentialRampToValueAtTime(0.001, now + 3.0 + tier * 0.6);
    wind.connect(lp).connect(wG).connect(this.masterGain);
    wind.start(now);
    wind.stop(now + 3.3 + tier * 0.6);

    // 4. Subtle brief high-frequency pressure ring (tinnitus echo) on close heavy hits
    if (p > 0.55) {
      const ring = this.ctx.createOscillator();
      ring.type = 'sine';
      ring.frequency.setValueAtTime(3150 + Math.random() * 240, now + 0.04);
      const rG = this.ctx.createGain();
      rG.gain.setValueAtTime(0.0001, now);
      rG.gain.linearRampToValueAtTime(Math.min(0.042, (p - 0.5) * 0.06), now + 0.06);
      rG.gain.exponentialRampToValueAtTime(0.0001, now + 1.35);
      ring.connect(rG).connect(this.masterGain);
      ring.start(now);
      ring.stop(now + 1.4);
    }

    // 5. Rolling valley canyon echoes
    for (let i = 0; i < 3 + Math.min(3, tier); i++) {
      const delay = 0.28 + i * 0.24 + Math.random() * 0.16;
      const ds = this.ctx.createBufferSource();
      ds.buffer = this.noiseBuffer;
      const dbp = this.ctx.createBiquadFilter();
      dbp.type = 'bandpass';
      dbp.frequency.value = 220 + Math.random() * 680;
      dbp.Q.value = 1.9;
      const dg = this.ctx.createGain();
      dg.gain.setValueAtTime(0.001, now + delay);
      dg.gain.linearRampToValueAtTime((0.18 + Math.random() * 0.12) * Math.min(1, p), now + delay + 0.05);
      dg.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.55);
      ds.connect(dbp).connect(dg).connect(this.masterGain);
      ds.start(now + delay);
      ds.stop(now + delay + 0.62);
    }
  }

  public startSingularityDrone(): void {
    if (!this.ctx || !this.masterGain || this.muted || this.singGain) return;
    const now = this.ctx.currentTime;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(175, now);
    filter.Q.value = 3.8;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.14);

    // Deeper tectonic beating sub-bass (34 Hz vs 36.2 Hz chest-level gravity pulse)
    const subA = this.ctx.createOscillator();
    subA.type = 'sine';
    subA.frequency.setValueAtTime(34, now);
    const subB = this.ctx.createOscillator();
    subB.type = 'sine';
    subB.frequency.setValueAtTime(36.2, now);

    // Shimmering detuned dual-voice Shepard-like harmonic choir
    const choir = this.ctx.createOscillator();
    choir.type = 'sawtooth';
    choir.frequency.setValueAtTime(68, now);
    const choirG = this.ctx.createGain();
    choirG.gain.value = 0.22;

    const choirB = this.ctx.createOscillator();
    choirB.type = 'triangle';
    choirB.frequency.setValueAtTime(136.8, now);
    const choirBG = this.ctx.createGain();
    choirBG.gain.value = 0.18;

    subA.connect(filter);
    subB.connect(filter);
    choir.connect(choirG).connect(filter);
    choirB.connect(choirBG).connect(filter);

    // Doppler-sweeping relativistic accretion wind (bandpass noise rushing around disk)
    let windSrc: AudioBufferSourceNode | null = null;
    let windBp: BiquadFilterNode | null = null;
    if (this.noiseBuffer) {
      windSrc = this.ctx.createBufferSource();
      windSrc.buffer = this.noiseBuffer;
      windSrc.loop = true;
      windBp = this.ctx.createBiquadFilter();
      windBp.type = 'bandpass';
      windBp.Q.value = 1.9;
      windBp.frequency.setValueAtTime(220, now);
      const wg = this.ctx.createGain();
      wg.gain.value = 0.34;
      windSrc.connect(windBp).connect(wg).connect(gain);
      windSrc.start(now);
    }

    filter.connect(gain).connect(this.masterGain);

    subA.start(now);
    subB.start(now);
    choir.start(now);
    choirB.start(now);

    this.singSubA = subA;
    this.singSubB = subB;
    this.singChoir = choir;
    this.singChoirB = choirB;
    this.singWindSrc = windSrc;
    this.singWindBp = windBp;
    this.singFilter = filter;
    this.singGain = gain;
  }

  public updateSingularityDrone(charge01: number, phase: number, mass01: number): void {
    if (!this.ctx || !this.singGain || !this.singFilter || !this.singSubA || !this.singSubB || !this.singChoir) return;
    const now = this.ctx.currentTime;
    const c = Math.max(0, Math.min(1, charge01));
    const m = Math.max(0, Math.min(1, mass01));
    this.singSubA.frequency.setTargetAtTime(34 + c * 22 + m * 8, now, 0.08);
    this.singSubB.frequency.setTargetAtTime(36.2 + c * 26 + phase * 1.9, now, 0.08);
    this.singChoir.frequency.setTargetAtTime(68 + c * 150 + m * 46 + (phase === 3 ? 42 : 0), now, 0.08);
    this.singChoirB?.frequency.setTargetAtTime(136.8 + c * 230 + m * 68 + (phase === 3 ? 64 : 0), now, 0.08);
    this.singFilter.frequency.setTargetAtTime(175 + c * 1120 + m * 460 + (phase === 3 ? 280 : 0), now, 0.09);
    this.singWindBp?.frequency.setTargetAtTime(220 + c * 980 + m * 360, now, 0.09);
    this.singGain.gain.setTargetAtTime(this.muted ? 0.0001 : Math.min(0.52, 0.22 + c * 0.20 + m * 0.10), now, 0.06);
  }

  public stopSingularityAndCollapse(power: number, phase: number, silenceSec: number): void {
    if (this.singGain && this.ctx) {
      const now = this.ctx.currentTime;
      // Instant vacuum hush: choke drone cleanly before Hawking detonation!
      this.singGain.gain.cancelScheduledValues(now);
      this.singGain.gain.setValueAtTime(Math.max(0.001, this.singGain.gain.value), now);
      this.singGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.024);
      const stopAt = now + 0.045;
      try {
        this.singSubA?.stop(stopAt);
        this.singSubB?.stop(stopAt);
        this.singChoir?.stop(stopAt);
        this.singChoirB?.stop(stopAt);
        this.singWindSrc?.stop(stopAt);
      } catch {
        // ignore
      }
      // Subtle high-vacuum reverse-suction pop right as the sphere snaps to a pinpoint!
      if (!this.muted && this.masterGain) {
        const suck = this.ctx.createOscillator();
        suck.type = 'sine';
        suck.frequency.setValueAtTime(280 + phase * 60, now);
        suck.frequency.exponentialRampToValueAtTime(92, now + Math.max(0.04, silenceSec * 0.85));
        const sG = this.ctx.createGain();
        sG.gain.setValueAtTime(0.14, now);
        sG.gain.exponentialRampToValueAtTime(0.001, now + Math.max(0.045, silenceSec * 0.9));
        suck.connect(sG).connect(this.masterGain);
        suck.start(now);
        suck.stop(now + Math.max(0.05, silenceSec));
      }
    }
    this.singSubA = null;
    this.singSubB = null;
    this.singChoir = null;
    this.singChoirB = null;
    this.singWindSrc = null;
    this.singWindBp = null;
    this.singFilter = null;
    this.singGain = null;

    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const tHit = this.ctx.currentTime + Math.max(0.04, Math.min(0.18, silenceSec));
    const p = Math.max(0.32, Math.min(1.25, power));

    // 1. Clean glass-crisp Hawking sub-bass collapse boom
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(165 + phase * 22, tHit);
    sub.frequency.exponentialRampToValueAtTime(21, tHit + 0.95 + phase * 0.22);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(0.001, tHit);
    subG.gain.linearRampToValueAtTime(Math.min(0.95, 0.72 * p), tHit + 0.015);
    subG.gain.exponentialRampToValueAtTime(0.001, tHit + 1.45 + phase * 0.25);
    sub.connect(subG).connect(this.masterGain);
    sub.start(tHit);
    sub.stop(tHit + 1.85);

    // 2. Relativistic crystalline whip-crack (distinct cold metallic signature!)
    const whip = this.ctx.createOscillator();
    whip.type = 'triangle';
    whip.frequency.setValueAtTime(1850 + phase * 420, tHit);
    whip.frequency.exponentialRampToValueAtTime(140, tHit + 0.36);
    const whipG = this.ctx.createGain();
    whipG.gain.setValueAtTime(0.001, tHit);
    whipG.gain.linearRampToValueAtTime(Math.min(0.42, 0.28 * p), tHit + 0.01);
    whipG.gain.exponentialRampToValueAtTime(0.001, tHit + 0.44);
    whip.connect(whipG).connect(this.masterGain);
    whip.start(tHit);
    whip.stop(tHit + 0.48);

    // 3. Stretched ethereal harmonic chime echo
    const chime = this.ctx.createOscillator();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(520 + phase * 110, tHit);
    chime.frequency.exponentialRampToValueAtTime(420, tHit + 1.8);
    const cG = this.ctx.createGain();
    cG.gain.setValueAtTime(0.001, tHit);
    cG.gain.linearRampToValueAtTime(Math.min(0.18, 0.11 * p), tHit + 0.04);
    cG.gain.exponentialRampToValueAtTime(0.0001, tHit + 2.1);
    chime.connect(cG).connect(this.masterGain);
    chime.start(tHit);
    chime.stop(tHit + 2.2);

    // 4. Shrapnel air-tear burst
    const burst = this.ctx.createBufferSource();
    burst.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1650 + phase * 350, tHit);
    bp.frequency.exponentialRampToValueAtTime(220, tHit + 1.45);
    bp.Q.value = 0.7;
    const bG = this.ctx.createGain();
    bG.gain.setValueAtTime(0.001, tHit);
    bG.gain.linearRampToValueAtTime(Math.min(0.68, 0.44 * p), tHit + 0.02);
    bG.gain.exponentialRampToValueAtTime(0.001, tHit + 1.6);
    burst.connect(bp).connect(bG).connect(this.masterGain);
    burst.start(tHit);
    burst.stop(tHit + 1.7);
  }

  /**
   * Procedural reactive destruction foley triggered by the shockwave cascade queue.
   * Layered synthesis with distance attenuation so every creak, snap, shatter, crumble,
   * mud uproot, pebble trickle & steam hiss feels physical and unmasked.
   */
  public playDestructionCue(
    kind: 'wood' | 'glass' | 'stone' | 'metal' | 'foliage' | 'creak' | 'mud' | 'pebble' | 'steam',
    distance: number,
    tier = 2
  ): void {
    if (!this.unlocked || !this.ctx || !this.masterGain || !this.noiseBuffer || this.muted || this.paused) return;
    if (distance > 130) return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.05, Math.min(1, 1 - distance / 130));
    const gainScale = atten * atten * Math.min(1.18, 0.55 + tier * 0.14);

    if (kind === 'creak') {
      // Tensile wood/stone stress groan immediately before snap
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      const baseF = 68 + Math.random() * 44;
      osc.frequency.setValueAtTime(baseF, now);
      osc.frequency.linearRampToValueAtTime(baseF * 1.65, now + 0.18);
      osc.frequency.exponentialRampToValueAtTime(baseF * 0.85, now + 0.34);
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(220 + Math.random() * 140, now);
      bp.Q.value = 5.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.18 * gainScale, now + 0.06);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      osc.connect(bp).connect(g).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.39);
      return;
    }

    if (kind === 'mud') {
      // Wet suction rip + heavy earthen rootball thud
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'bandpass';
      lp.frequency.setValueAtTime(260 + Math.random() * 120, now);
      lp.frequency.exponentialRampToValueAtTime(75, now + 0.42);
      lp.Q.value = 2.4;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.30 * gainScale, now + 0.035);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      src.connect(lp).connect(g).connect(this.masterGain);
      src.start(now, Math.random() * 0.4, 0.5);
      src.stop(now + 0.52);
      return;
    }

    if (kind === 'pebble') {
      // Fine post-collapse gravel trickle cluster
      const taps = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < taps; i++) {
        const dt = i * (0.045 + Math.random() * 0.055);
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1400 + Math.random() * 1800, now + dt);
        bp.Q.value = 3.2;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, now + dt);
        g.gain.linearRampToValueAtTime(0.095 * gainScale, now + dt + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0008, now + dt + 0.075);
        src.connect(bp).connect(g).connect(this.masterGain);
        src.start(now + dt, Math.random() * 0.6, 0.09);
        src.stop(now + dt + 0.1);
      }
      return;
    }

    if (kind === 'steam') {
      // High-frequency sizzling flash-boil when incandescent debris meets rain or water
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3400 + Math.random() * 900, now);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.14 * gainScale, now + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.58);
      src.connect(hp).connect(g).connect(this.masterGain);
      src.start(now, Math.random() * 0.4, 0.62);
      src.stop(now + 0.65);
      return;
    }

    if (kind === 'wood') {
      // Dry snapping crack + resonant hollow knock
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(640 + Math.random() * 320, now);
      bp.frequency.exponentialRampToValueAtTime(145, now + 0.25);
      bp.Q.value = 1.9;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.32 * gainScale, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      src.connect(bp).connect(g).connect(this.masterGain);
      src.start(now, Math.random() * 0.5, 0.3);
      src.stop(now + 0.31);
      return;
    }

    if (kind === 'glass') {
      // Crisp high-frequency tinkling shatter cluster
      for (let i = 0; i < 4; i++) {
        const dt = i * 0.028 + Math.random() * 0.02;
        const osc = this.ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(2400 + Math.random() * 3200, now + dt);
        osc.frequency.exponentialRampToValueAtTime(1050 + Math.random() * 900, now + dt + 0.14);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, now + dt);
        g.gain.linearRampToValueAtTime(0.105 * gainScale, now + dt + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0005, now + dt + 0.16);
        osc.connect(g).connect(this.masterGain);
        osc.start(now + dt);
        osc.stop(now + dt + 0.18);
      }
      return;
    }

    if (kind === 'metal') {
      // Resonant bent-iron clang with harmonic overtone
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(240 + Math.random() * 140, now);
      osc.frequency.exponentialRampToValueAtTime(115, now + 0.55);
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 680 + Math.random() * 480;
      bp.Q.value = 6.5;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.24 * gainScale, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.62);
      osc.connect(bp).connect(g).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.66);
      return;
    }

    if (kind === 'stone') {
      // Heavy crumbling masonry thud & cascading gravel tail
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(340 + Math.random() * 180, now);
      lp.frequency.exponentialRampToValueAtTime(88, now + 0.72);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.38 * gainScale, now + 0.018);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
      src.connect(lp).connect(g).connect(this.masterGain);
      src.start(now, Math.random() * 0.4, 0.8);
      src.stop(now + 0.82);
      return;
    }

    // foliage whoosh
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1250 + Math.random() * 450, now);
    bp.Q.value = 0.9;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11 * gainScale, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    src.connect(bp).connect(g).connect(this.masterGain);
    src.start(now, Math.random() * 0.5, 0.36);
    src.stop(now + 0.38);
  }

  /** Ethereal ascending cathedral organ/choir charge while holding the Rosary Cross button. */
  public startHolyCrossCharge(): void {
    if (!this.ctx || !this.masterGain || this.muted || this.crossGain) return;
    const now = this.ctx.currentTime;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, now);
    filter.Q.value = 2.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.20, now + 0.14);

    // Open liturgical fifth + shimmering octave
    const oscA = this.ctx.createOscillator();
    oscA.type = 'triangle';
    oscA.frequency.setValueAtTime(220, now);
    const oscB = this.ctx.createOscillator();
    oscB.type = 'sine';
    oscB.frequency.setValueAtTime(330, now);
    const oscC = this.ctx.createOscillator();
    oscC.type = 'sawtooth';
    oscC.frequency.setValueAtTime(440.5, now);
    const cG = this.ctx.createGain();
    cG.gain.value = 0.22;

    oscA.connect(filter);
    oscB.connect(filter);
    oscC.connect(cG).connect(filter);
    filter.connect(gain).connect(this.masterGain);

    oscA.start(now);
    oscB.start(now);
    oscC.start(now);

    this.crossOscA = oscA;
    this.crossOscB = oscB;
    this.crossOscC = oscC;
    this.crossFilter = filter;
    this.crossGain = gain;
  }

  public updateHolyCrossCharge(charge01: number): void {
    if (!this.ctx || !this.crossGain || !this.crossFilter) return;
    const now = this.ctx.currentTime;
    const c = Math.max(0, Math.min(1, charge01));
    const root = 220 * Math.pow(1.5, c * 0.5);
    this.crossOscA?.frequency.setTargetAtTime(root, now, 0.06);
    this.crossOscB?.frequency.setTargetAtTime(root * 1.498, now, 0.06);
    this.crossOscC?.frequency.setTargetAtTime(root * 2.004, now, 0.06);
    this.crossFilter.frequency.setTargetAtTime(520 + c * 2400, now, 0.08);
    this.crossGain.gain.setTargetAtTime(this.muted ? 0.0001 : 0.16 + c * 0.18, now, 0.06);
  }

  public stopHolyCrossCharge(): void {
    if (this.crossGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.crossGain.gain.cancelScheduledValues(now);
      this.crossGain.gain.setTargetAtTime(0.0001, now, 0.03);
      const stopAt = now + 0.12;
      try {
        this.crossOscA?.stop(stopAt);
        this.crossOscB?.stop(stopAt);
        this.crossOscC?.stop(stopAt);
      } catch {
        // ignore
      }
    }
    this.crossOscA = null;
    this.crossOscB = null;
    this.crossOscC = null;
    this.crossFilter = null;
    this.crossGain = null;
  }

  /** Iconic Dante's Inferno crucifix bell chime + heavenly brass swell + radiant sonic whip! */
  public playHolyCrossRelease(charge01: number, tier: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const p = 0.72 + Math.max(0, Math.min(1, charge01)) * 0.45;

    // 1. Resonant sacred bell strike (inharmonic cathedral partials)
    const base = tier >= 3 ? 293.66 : tier === 2 ? 261.63 : 246.94;
    const partials = [
      { ratio: 1.0, amp: 0.30, dur: 1.9 },
      { ratio: 2.0, amp: 0.20, dur: 1.5 },
      { ratio: 2.41, amp: 0.12, dur: 1.2 },
      { ratio: 3.0, amp: 0.10, dur: 1.1 },
      { ratio: 4.02, amp: 0.07, dur: 0.85 },
    ];
    for (const part of partials) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * part.ratio, now);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(part.amp * p, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0005, now + part.dur + tier * 0.2);
      osc.connect(g).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + part.dur + tier * 0.22 + 0.05);
    }

    // 2. Radiant celestial sub-punch + golden air-shear sweep
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(145 + tier * 14, now);
    sub.frequency.exponentialRampToValueAtTime(36, now + 0.55);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(0.001, now);
    subG.gain.linearRampToValueAtTime(0.42 * p, now + 0.015);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    sub.connect(subG).connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.66);

    const whoosh = this.ctx.createBufferSource();
    whoosh.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(2800 + tier * 400, now);
    bp.frequency.exponentialRampToValueAtTime(320, now + 0.85);
    const wg = this.ctx.createGain();
    wg.gain.setValueAtTime(0.001, now);
    wg.gain.linearRampToValueAtTime(0.38 * p, now + 0.03);
    wg.gain.exponentialRampToValueAtTime(0.001, now + 0.92);
    whoosh.connect(bp).connect(wg).connect(this.masterGain);
    whoosh.start(now);
    whoosh.stop(now + 0.96);
  }

  /** Crystalline holy-strike resonance layered with tactile material collision crunch. */
  public playHolyCrossCollision(
    kind: 'wood' | 'stone' | 'glass' | 'metal' | 'foliage',
    distance: number,
    charge01: number
  ): void {
    if (!this.unlocked || !this.ctx || !this.masterGain || this.muted || this.paused) return;
    if (distance > 120) return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.12, Math.min(1, 1 - distance / 120));
    const gainScale = atten * (0.65 + charge01 * 0.35);

    // High crystalline bell sparkle at exact contact point
    const ping = this.ctx.createOscillator();
    ping.type = 'triangle';
    const pingFreq = kind === 'glass' ? 2200 : kind === 'metal' ? 1480 : kind === 'stone' ? 980 : 1220;
    ping.frequency.setValueAtTime(pingFreq * (0.94 + Math.random() * 0.14), now);
    ping.frequency.exponentialRampToValueAtTime(pingFreq * 0.58, now + 0.24);
    const pg = this.ctx.createGain();
    pg.gain.setValueAtTime(0.001, now);
    pg.gain.linearRampToValueAtTime(0.12 * gainScale, now + 0.004);
    pg.gain.exponentialRampToValueAtTime(0.0005, now + 0.28);
    ping.connect(pg).connect(this.masterGain);
    ping.start(now);
    ping.stop(now + 0.3);

    // Reuse existing rich physical foley layer underneath the sacred ping
    this.playDestructionCue(kind, distance, charge01 > 0.7 ? 3 : 2);
  }

  public dispose(): void {
    this.stopHolyCrossCharge();
    try {
      this.singSubA?.stop();
      this.singSubB?.stop();
      this.singChoir?.stop();
      this.singChoirB?.stop();
      this.singWindSrc?.stop();
    } catch {
      // ignore
    }
    this.singSubA = null;
    this.singSubB = null;
    this.singChoir = null;
    this.singChoirB = null;
    this.singWindSrc = null;
    this.singWindBp = null;
    this.singFilter = null;
    this.singGain = null;
    for (const id of this.thunderTimers) {
      window.clearTimeout(id);
    }
    this.thunderTimers.length = 0;
    try {
      this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
  }
}
