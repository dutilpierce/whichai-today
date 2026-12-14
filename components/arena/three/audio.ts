// Original synthesized sound: no samples, no borrowed music. Off until the viewer unmutes, and never needed to
// understand a result. Cues fire when forward playback crosses an event; seeking backwards is silent.
import type { IndexedReplay } from "@/lib/arena/timeline";

export class ArenaAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private ambience: AudioBufferSourceNode | null = null;
  private lastTick = 0;
  private muted = true;

  setMuted(muted: boolean) {
    this.muted = muted;
    if (!muted) this.ensure();
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.55, this.ctx.currentTime, 0.05);
  }

  private ensure() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(this.ctx.destination);
    const length = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      data[i] = (seed / 0x7fffffff) * 2 - 1;
    }
    // Crowd murmur: band-passed noise, slowly breathing.
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const band = this.ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 520;
    band.Q.value = 0.6;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.05;
    source.connect(band).connect(gain).connect(this.master);
    source.start();
    this.ambience = source;
  }

  private noiseHit(duration: number, freq: number, q: number, level: number, type: BiquadFilterType = "bandpass", delay = 0) {
    if (!this.ctx || !this.master || !this.noise) return;
    const t = this.ctx.currentTime + delay;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t);
    filter.Q.value = q;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(level, t);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(t, Math.random() * 1.5);
    source.stop(t + duration + 0.05);
  }

  private tone(freq: number, duration: number, level: number, type: OscillatorType = "sine", slideTo?: number, delay = 0) {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + duration);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    const lowpass = this.ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = 2400;
    osc.connect(lowpass).connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + duration + 0.05);
  }

  private impact(kind: "hit" | "heavy" | "guarded" | "countered") {
    if (kind === "guarded" || kind === "countered") {
      this.tone(1180, 0.35, 0.12, "triangle");
      this.tone(1730, 0.25, 0.06, "triangle");
      this.noiseHit(0.12, 3200, 1.2, 0.25);
    }
    if (kind !== "guarded") {
      this.tone(kind === "heavy" ? 70 : 110, kind === "heavy" ? 0.45 : 0.22, kind === "heavy" ? 0.5 : 0.3, "sine", 40);
      this.noiseHit(kind === "heavy" ? 0.3 : 0.16, kind === "heavy" ? 700 : 1100, 0.8, kind === "heavy" ? 0.55 : 0.35);
    }
  }

  private roar(level: number) {
    this.noiseHit(1.4, 700, 0.5, level, "bandpass");
    this.noiseHit(1.1, 1400, 0.7, level * 0.6, "bandpass", 0.05);
  }

  private sting() {
    // A short original fanfare: rising fifths into a major chord.
    const notes = [196, 294, 392];
    notes.forEach((f, i) => this.tone(f, 0.5, 0.16, "sawtooth", undefined, i * 0.12));
    [392, 494, 587, 784].forEach((f) => this.tone(f, 1.6, 0.09, "sawtooth", undefined, 0.42));
    this.tone(98, 1.8, 0.2, "sine", undefined, 0.42);
  }

  /** Call every frame with the playback tick. */
  update(index: IndexedReplay, tick: number, playing: boolean) {
    const from = this.lastTick;
    this.lastTick = tick;
    if (this.muted || !playing || !this.ctx || tick <= from || tick - from > 30) return;
    const crossed = (at: number) => at > from && at <= tick;
    for (const side of ["a", "b"] as const) {
      for (const attack of index.byActor[side].attacks) {
        const c = attack.tick + attack.contactAt;
        if (crossed(attack.tick + Math.max(2, attack.contactAt - 12))) {
          if (attack.move === "cast" || attack.move === "special") this.tone(attack.move === "special" ? 220 : 520, 0.5, 0.12, "sine", attack.move === "special" ? 880 : 1300);
          else this.noiseHit(0.22, 1800, 0.7, 0.22, "bandpass");
        }
        if (crossed(c)) {
          if (attack.result === "dodged") this.noiseHit(0.25, 900, 0.6, 0.2);
          else this.impact(attack.result === "guarded" ? "guarded" : attack.result === "countered" ? "countered" : attack.move === "heavy" || attack.move === "special" ? "heavy" : "hit");
          if (attack.move === "heavy" || attack.move === "special") this.roar(0.18);
        }
      }
      for (const pose of index.byActor[side].poses) {
        if (pose.pose === "charge" && crossed(pose.tick)) this.tone(110, 0.9, 0.18, "sawtooth", 440);
      }
    }
    if (index.result && crossed(index.result.tick)) {
      this.sting();
      this.roar(0.32);
    }
  }

  seek(tick: number) {
    this.lastTick = tick;
  }

  dispose() {
    this.ambience?.stop();
    void this.ctx?.close();
    this.ctx = null;
  }
}
