// Sound for the Christmas opening, synthesized with Web Audio (no audio files).
// Starts only after a tap (browsers require it) and can be muted.

let ctx = null, master = null, bed = null, heart = null, muted = false;

function ac() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.9;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);
  return ctx;
}

function noiseBuffer(sec = 2) {
  const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate);
  const d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
  return b;
}

function env(g, t, a, peak, d) {
  g.gain.cancelScheduledValues(t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}

function tone(freq, { type = 'sine', at = 0, a = 0.01, peak = 0.2, d = 1.2, dest = null, detune = 0 } = {}) {
  if (!ac()) return;
  dest = dest || master;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq; o.detune.value = detune;
  o.connect(g).connect(dest);
  env(g, t, a, peak, d);
  o.start(t); o.stop(t + a + d + 0.05);
}

const raw = {
  get muted() { return muted; },
  unlock() { if (ac() && ctx.state === 'suspended') ctx.resume(); },
  setMuted(m) {
    muted = m;
    if (master) master.gain.setTargetAtTime(m ? 0 : 0.9, ctx.currentTime, 0.08);
    try { localStorage.setItem('bn-intro-muted', m ? '1' : ''); } catch { /* private mode */ }
  },
  loadPref() { try { muted = localStorage.getItem('bn-intro-muted') === '1'; } catch { /* ignore */ } return muted; },

  // A low, dark night drone with drifting wind. mood: 'night' | 'tense' | 'warm'
  bed(mood = 'night') {
    if (!ac()) return;
    const t = ctx.currentTime;
    if (bed) { const old = bed; old.g.gain.setTargetAtTime(0.0001, t, 0.8); setTimeout(() => old.nodes.forEach((n) => { try { n.stop(); } catch { /* done */ } }), 4000); }
    const g = ctx.createGain(); g.gain.value = 0.0001; g.connect(master);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = mood === 'warm' ? 1400 : 520; lp.Q.value = 0.6; lp.connect(g);
    const root = mood === 'warm' ? 110 : mood === 'tense' ? 61.7 : 73.4; // A2 / B1 / D2
    const nodes = [];
    const chord = mood === 'warm' ? [1, 1.25, 1.5, 2] : mood === 'tense' ? [1, 1.06, 1.5] : [1, 1.5, 2, 2.4];
    chord.forEach((m, i) => {
      const o = ctx.createOscillator(); o.type = i % 2 ? 'triangle' : 'sawtooth';
      o.frequency.value = root * m; o.detune.value = (i - 1.5) * 7;
      const og = ctx.createGain(); og.gain.value = i === 0 ? 0.16 : 0.07;
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.07 + i * 0.03; lg.gain.value = 0.04;
      lfo.connect(lg).connect(og.gain);
      o.connect(og).connect(lp); o.start(); lfo.start(); nodes.push(o, lfo);
    });
    // wind
    const n = ctx.createBufferSource(); n.buffer = noiseBuffer(4); n.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 420; bp.Q.value = 0.7;
    const ng = ctx.createGain(); ng.gain.value = mood === 'warm' ? 0.05 : 0.14;
    const wl = ctx.createOscillator(), wg = ctx.createGain(); wl.frequency.value = 0.09; wg.gain.value = 260;
    wl.connect(wg).connect(bp.frequency);
    n.connect(bp).connect(ng).connect(g); n.start(); wl.start(); nodes.push(n, wl);
    const level = mood === 'tense' ? 0.55 : 0.45;
    g.gain.setTargetAtTime(level, t, 1.2);
    bed = { g, nodes, level };
  },
  stopBed(fade = 1) {
    if (!bed || !ctx) return;
    const old = bed; bed = null;
    old.g.gain.setTargetAtTime(0.0001, ctx.currentTime, fade / 3);
    setTimeout(() => old.nodes.forEach((x) => { try { x.stop(); } catch { /* done */ } }), fade * 1000 + 500);
  },

  // Lower the music while the narrator speaks.
  duck(on) {
    if (!bed || !ctx) return;
    bed.g.gain.setTargetAtTime(on ? bed.level * 0.35 : bed.level, ctx.currentTime, 0.25);
  },

  heartbeat(on, bpm = 92) {
    if (heart) { clearInterval(heart); heart = null; }
    if (!on || !ac()) return;
    const beat = () => {
      tone(55, { peak: 0.5, a: 0.005, d: 0.16, type: 'sine' });
      tone(48, { at: 0.22, peak: 0.35, a: 0.005, d: 0.18, type: 'sine' });
    };
    beat(); heart = setInterval(beat, 60000 / bpm);
  },

  tick() { tone(1900, { type: 'triangle', peak: 0.05, a: 0.002, d: 0.06 }); tone(640, { type: 'sine', peak: 0.06, a: 0.002, d: 0.05 }); },
  tap() { tone(520, { type: 'triangle', peak: 0.07, a: 0.004, d: 0.12 }); },
  right() { [784, 1175].forEach((f, i) => tone(f, { at: i * 0.09, type: 'triangle', peak: 0.12, d: 0.7 })); },
  wrong() { tone(110, { type: 'sawtooth', peak: 0.12, a: 0.01, d: 0.35, detune: -20 }); tone(116, { type: 'sawtooth', peak: 0.1, a: 0.01, d: 0.35 }); },
  thud() {
    if (!ac()) return;
    tone(60, { peak: 0.6, a: 0.005, d: 0.5 }); tone(42, { at: 0.02, peak: 0.4, a: 0.005, d: 0.7 });
    const n = ctx.createBufferSource(); n.buffer = noiseBuffer(0.5);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 300;
    const g = ctx.createGain(); n.connect(f).connect(g).connect(master); env(g, ctx.currentTime, 0.005, 0.5, 0.4); n.start();
  },
  crack() {
    if (!ac()) return;
    const n = ctx.createBufferSource(); n.buffer = noiseBuffer(0.4);
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1800;
    const g = ctx.createGain(); n.connect(f).connect(g).connect(master); env(g, ctx.currentTime, 0.002, 0.7, 0.25); n.start();
    tone(90, { peak: 0.35, a: 0.003, d: 0.3 });
  },
  chime(big = false) {
    const notes = big ? [523, 659, 784, 1047, 1319, 1568] : [784, 988, 1175];
    notes.forEach((f, i) => { tone(f, { at: i * 0.11, type: 'sine', peak: 0.13, d: 2.2 }); tone(f * 2.01, { at: i * 0.11, type: 'sine', peak: 0.03, d: 1.4 }); });
  },
  coins(n = 14) {
    for (let i = 0; i < n; i++) {
      const f = 2600 + Math.random() * 2400, at = Math.random() * 1.6;
      tone(f, { at, type: 'triangle', peak: 0.04 + Math.random() * 0.04, a: 0.001, d: 0.18 });
      tone(f * 1.48, { at: at + 0.005, type: 'sine', peak: 0.025, a: 0.001, d: 0.25 });
    }
  },
  whoosh() {
    if (!ac()) return;
    const n = ctx.createBufferSource(); n.buffer = noiseBuffer(1.2);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(300, ctx.currentTime); f.frequency.exponentialRampToValueAtTime(2400, ctx.currentTime + 0.9);
    const g = ctx.createGain(); n.connect(f).connect(g).connect(master); env(g, ctx.currentTime, 0.3, 0.35, 0.7); n.start();
  },
  stopAll() { this.heartbeat(false); this.stopBed(0.8); },
};

// Sound is a nice-to-have: an audio error must never stop the story.
export const sfx = new Proxy(raw, {
  get(t, k) {
    const v = Reflect.get(t, k, t);
    if (typeof v !== 'function') return v;
    return (...args) => { try { return v.apply(t, args); } catch (e) { console.warn('intro sound', e); return undefined; } };
  },
});
