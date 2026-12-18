// Procedural sound, no files: a soft studio drone, and on the ride an engine note + wind that follow speed.
// Off until the visitor turns it on (browsers need a click to start audio anyway).
export class Sound {
  on = false;
  private ctx?: AudioContext;
  private master?: GainNode;
  private engine?: { a: OscillatorNode; b: OscillatorNode; lp: BiquadFilterNode; g: GainNode };
  private wind?: { bp: BiquadFilterNode; g: GainNode };
  private drone?: GainNode;

  private init(): void {
    const ctx = new AudioContext();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
    this.master = master;

    // engine: two detuned oscillators through a low-pass
    const a = ctx.createOscillator();
    a.type = 'sawtooth';
    const b = ctx.createOscillator();
    b.type = 'square';
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 6;
    const g = ctx.createGain();
    g.gain.value = 0;
    const bg = ctx.createGain();
    bg.gain.value = 0.35;
    a.connect(lp);
    b.connect(bg).connect(lp);
    lp.connect(g).connect(master);
    a.start();
    b.start();
    this.engine = { a, b, lp, g };

    // wind: looping noise through a band-pass
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = last * 0.97 + (Math.random() * 2 - 1) * 0.03;
      d[i] = last * 6;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.6;
    const wg = ctx.createGain();
    wg.gain.value = 0;
    src.connect(bp).connect(wg).connect(master);
    src.start();
    this.wind = { bp, g: wg };

    // studio drone: two sines with a slow swell
    const drone = ctx.createGain();
    drone.gain.value = 0;
    for (const [f, v] of [[55, 0.5], [82.4, 0.32], [110.3, 0.12]] as const) {
      const o = ctx.createOscillator();
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = v;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07 + f / 4000;
      const lg = ctx.createGain();
      lg.gain.value = v * 0.6;
      lfo.connect(lg).connect(og.gain);
      o.connect(og).connect(drone);
      o.start();
      lfo.start();
    }
    drone.connect(master);
    this.drone = drone;
  }

  toggle(): boolean {
    if (!this.ctx) this.init();
    this.on = !this.on;
    const ctx = this.ctx!;
    if (this.on) void ctx.resume();
    this.master!.gain.setTargetAtTime(this.on ? 0.5 : 0, ctx.currentTime, 0.25);
    return this.on;
  }

  /** a short glassy tick for UI choices */
  tick(high = false): void {
    if (!this.ctx || !this.on) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(high ? 2400 : 1600, t);
    o.frequency.exponentialRampToValueAtTime(high ? 1800 : 1100, t + 0.08);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + 0.14);
  }

  /** called every frame */
  update(mode: 'studio' | 'ride' | 'off', speed: number): void {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime;
    const ride = mode === 'ride';
    const e = this.engine!;
    const f = 34 + speed * 1.5;
    e.a.frequency.setTargetAtTime(f, t, 0.15);
    e.b.frequency.setTargetAtTime(f * 0.501, t, 0.15);
    e.lp.frequency.setTargetAtTime(220 + speed * 18, t, 0.2);
    e.g.gain.setTargetAtTime(ride ? 0.09 : 0, t, 0.4);
    this.wind!.bp.frequency.setTargetAtTime(400 + speed * 22, t, 0.3);
    this.wind!.g.gain.setTargetAtTime(ride ? Math.min(0.5, speed / 120) : 0, t, 0.4);
    this.drone!.gain.setTargetAtTime(mode === 'studio' ? 0.16 : 0.03, t, 0.8);
  }
}
