// APU: two pulse channels, one wave channel, one noise channel.
// Clocked per M-cycle; the frame sequencer runs at 512 Hz (every 8192 T-cycles).

const DUTY = [
  [0, 0, 0, 0, 0, 0, 0, 1], // 12.5%
  [1, 0, 0, 0, 0, 0, 0, 1], // 25%
  [1, 0, 0, 0, 0, 1, 1, 1], // 50%
  [0, 1, 1, 1, 1, 1, 1, 0], // 75%
];

const NOISE_DIVISORS = [8, 16, 32, 48, 64, 80, 96, 112];

class PulseChannel {
  constructor(apu, hasSweep) {
    this.apu = apu;
    this.hasSweep = hasSweep;
    this.reset();
  }

  reset() {
    this.enabled = false;
    this.dacEnabled = false;
    this.duty = 2;
    this.dutyPos = 0;
    this.freq = 0;
    this.period = 8;
    this.timer = 0;
    this.length = 0;
    this.lengthEnable = false;
    this.volume = 0;
    this.envVolume = 0;
    this.envTimer = 0;
    this.envPeriod = 0;
    this.envIncrease = false;
    this.sweepPeriod = 0;
    this.sweepDir = 0;
    this.sweepShift = 0;
    this.sweepTimer = 0;
    this.sweepEnabled = false;
    this.sweepShadow = 0;
  }

  updatePeriod() {
    this.period = (2048 - this.freq) * 4;
  }

  trigger() {
    this.enabled = this.dacEnabled;
    if (this.length === 0) this.length = 64;
    this.timer = this.period;
    this.dutyPos = 0;
    this.volume = this.envVolume;
    this.envTimer = this.envPeriod || 8;
    if (this.hasSweep) {
      this.sweepShadow = this.freq;
      this.sweepTimer = this.sweepPeriod || 8;
      this.sweepEnabled = this.sweepPeriod > 0 || this.sweepShift > 0;
      if (this.sweepShift > 0) this.calcSweep();
    }
  }

  calcSweep() {
    const delta = this.sweepShadow >> this.sweepShift;
    const next = this.sweepDir ? this.sweepShadow - delta : this.sweepShadow + delta;
    if (next > 2047) this.enabled = false;
    return next;
  }

  clockSweep() {
    if (!this.hasSweep || !this.sweepEnabled) return;
    if (--this.sweepTimer <= 0) {
      this.sweepTimer = this.sweepPeriod || 8;
      if (this.sweepPeriod > 0 && this.sweepShift > 0) {
        const next = this.calcSweep();
        if (next <= 2047) {
          this.sweepShadow = next;
          this.freq = next;
          this.updatePeriod();
          this.calcSweep();
        }
      }
    }
  }

  tick(t) {
    if (!this.enabled) return;
    this.timer -= t;
    while (this.timer <= 0) {
      this.timer += this.period;
      this.dutyPos = (this.dutyPos + 1) & 7;
    }
  }

  clockEnvelope() {
    if (this.envPeriod === 0) return;
    if (--this.envTimer <= 0) {
      this.envTimer = this.envPeriod;
      if (this.envIncrease && this.volume < 15) this.volume++;
      else if (!this.envIncrease && this.volume > 0) this.volume--;
    }
  }

  clockLength() {
    if (this.lengthEnable && this.length > 0) {
      this.length--;
      if (this.length === 0) this.enabled = false;
    }
  }

  get output() {
    if (!this.enabled || !this.dacEnabled) return 0;
    return DUTY[this.duty][this.dutyPos] ? this.volume : 0;
  }
}

class WaveChannel {
  constructor(apu) {
    this.apu = apu;
    this.reset();
  }

  reset() {
    this.enabled = false;
    this.dacEnabled = false;
    this.freq = 0;
    this.period = 8;
    this.timer = 0;
    this.pos = 0;
    this.length = 0;
    this.lengthEnable = false;
    this.level = 0;
  }

  updatePeriod() {
    this.period = (2048 - this.freq) * 2;
  }

  trigger() {
    this.enabled = this.dacEnabled;
    if (this.length === 0) this.length = 256;
    this.timer = this.period;
    this.pos = 0;
  }

  tick(t) {
    if (!this.enabled) return;
    this.timer -= t;
    while (this.timer <= 0) {
      this.timer += this.period;
      this.pos = (this.pos + 1) & 31;
    }
  }

  clockLength() {
    if (this.lengthEnable && this.length > 0) {
      this.length--;
      if (this.length === 0) this.enabled = false;
    }
  }

  get output() {
    if (!this.enabled || !this.dacEnabled || this.level === 0) return 0;
    const byte = this.apu.waveRam[this.pos >> 1];
    const nibble = (this.pos & 1) ? (byte & 0x0f) : (byte >> 4);
    const shift = [4, 0, 1, 2][this.level];
    return nibble >> shift;
  }
}

class NoiseChannel {
  constructor(apu) {
    this.apu = apu;
    this.reset();
  }

  reset() {
    this.enabled = false;
    this.dacEnabled = false;
    this.period = 16;
    this.timer = 0;
    this.lfsr = 0x7fff;
    this.width = 0;
    this.divisor = 0;
    this.shift = 0;
    this.length = 0;
    this.lengthEnable = false;
    this.volume = 0;
    this.envVolume = 0;
    this.envTimer = 0;
    this.envPeriod = 0;
    this.envIncrease = false;
  }

  updatePeriod() {
    this.period = NOISE_DIVISORS[this.divisor] * (1 << this.shift) * 2;
  }

  trigger() {
    this.enabled = this.dacEnabled;
    if (this.length === 0) this.length = 64;
    this.timer = this.period;
    this.lfsr = 0x7fff;
    this.volume = this.envVolume;
    this.envTimer = this.envPeriod || 8;
  }

  tick(t) {
    if (!this.enabled) return;
    this.timer -= t;
    while (this.timer <= 0) {
      this.timer += this.period;
      const bit = (this.lfsr & 1) ^ ((this.lfsr >> 1) & 1);
      this.lfsr = (this.lfsr >> 1) | (bit << 14);
      if (this.width) {
        this.lfsr = (this.lfsr & ~0x40) | (bit << 6);
      }
    }
  }

  clockEnvelope() {
    if (this.envPeriod === 0) return;
    if (--this.envTimer <= 0) {
      this.envTimer = this.envPeriod;
      if (this.envIncrease && this.volume < 15) this.volume++;
      else if (!this.envIncrease && this.volume > 0) this.volume--;
    }
  }

  clockLength() {
    if (this.lengthEnable && this.length > 0) {
      this.length--;
      if (this.length === 0) this.enabled = false;
    }
  }

  get output() {
    if (!this.enabled || !this.dacEnabled) return 0;
    return (this.lfsr & 1) === 0 ? this.volume : 0;
  }
}

export class APU {
  constructor(bus) {
    this.bus = bus;
    this.io = bus.io;
    this.waveRam = new Uint8Array(16);
    this.powered = false;
    this.pulse1 = new PulseChannel(this, true);
    this.pulse2 = new PulseChannel(this, false);
    this.wave = new WaveChannel(this);
    this.noise = new NoiseChannel(this);
    this.frameTimer = 0;
    this.frameStep = 0;
    this.sampleRate = 48000;
    this.samplePeriod = 4194304 / 48000;
    this.sampleAcc = 0;
    this.onSample = null;
    this.dcL = 0;
    this.dcR = 0;
    this.prevL = 0;
    this.prevR = 0;
  }

  reset() {
    this.waveRam.fill(0);
    this.powered = false;
    for (const ch of this.channels) ch.reset();
    this.frameTimer = 0;
    this.frameStep = 0;
    this.sampleAcc = 0;
  }

  get channels() {
    return [this.pulse1, this.pulse2, this.wave, this.noise];
  }

  setSampleRate(rate) {
    this.sampleRate = rate;
    this.samplePeriod = 4194304 / rate;
  }

  // --- register access ---
  read(addr) {
    const h = addr & 0xff;
    if (h === 0x26) {
      let v = this.powered ? 0x80 : 0x00;
      v |= this.pulse1.enabled ? 1 : 0;
      v |= this.pulse2.enabled ? 2 : 0;
      v |= this.wave.enabled ? 4 : 0;
      v |= this.noise.enabled ? 8 : 0;
      return v | 0x70;
    }
    if (h >= 0x30 && h <= 0x3f) return this.waveRam[h - 0x30];
    // Write-only registers read as 0xFF.
    if ([0x10, 0x11, 0x13, 0x14, 0x16, 0x18, 0x1a, 0x1b, 0x1d, 0x1e, 0x20, 0x21, 0x22, 0x23].includes(h)) {
      return 0xff;
    }
    return this.io[h] | 0x00;
  }

  write(addr, value) {
    const h = addr & 0xff;
    const v = value & 0xff;

    if (h === 0x26) {
      const wasOn = this.powered;
      this.powered = (v & 0x80) !== 0;
      if (wasOn && !this.powered) {
        for (let i = 0x10; i <= 0x25; i++) this.io[i] = 0;
        for (const ch of this.channels) ch.reset();
      }
      return;
    }
    if (h >= 0x30 && h <= 0x3f) {
      this.waveRam[h - 0x30] = v;
      return;
    }
    if (!this.powered) return; // ignored while the APU is off

    this.io[h] = v;

    switch (h) {
      // ---- pulse 1 ----
      case 0x10:
        this.pulse1.sweepPeriod = (v >> 4) & 0x07;
        this.pulse1.sweepDir = (v >> 3) & 1;
        this.pulse1.sweepShift = v & 0x07;
        break;
      case 0x11:
        this.pulse1.duty = (v >> 6) & 0x03;
        this.pulse1.length = 64 - (v & 0x3f);
        break;
      case 0x12:
        this.pulse1.envVolume = (v >> 4) & 0x0f;
        this.pulse1.envIncrease = (v & 0x08) !== 0;
        this.pulse1.envPeriod = v & 0x07;
        this.pulse1.dacEnabled = (v & 0xf8) !== 0;
        if (!this.pulse1.dacEnabled) this.pulse1.enabled = false;
        break;
      case 0x13:
        this.pulse1.freq = (this.pulse1.freq & 0x700) | v;
        this.pulse1.updatePeriod();
        break;
      case 0x14:
        this.pulse1.freq = (this.pulse1.freq & 0xff) | ((v & 0x07) << 8);
        this.pulse1.updatePeriod();
        this.pulse1.lengthEnable = (v & 0x40) !== 0;
        if (v & 0x80) this.pulse1.trigger();
        break;

      // ---- pulse 2 ----
      case 0x16:
        this.pulse2.duty = (v >> 6) & 0x03;
        this.pulse2.length = 64 - (v & 0x3f);
        break;
      case 0x17:
        this.pulse2.envVolume = (v >> 4) & 0x0f;
        this.pulse2.envIncrease = (v & 0x08) !== 0;
        this.pulse2.envPeriod = v & 0x07;
        this.pulse2.dacEnabled = (v & 0xf8) !== 0;
        if (!this.pulse2.dacEnabled) this.pulse2.enabled = false;
        break;
      case 0x18:
        this.pulse2.freq = (this.pulse2.freq & 0x700) | v;
        this.pulse2.updatePeriod();
        break;
      case 0x19:
        this.pulse2.freq = (this.pulse2.freq & 0xff) | ((v & 0x07) << 8);
        this.pulse2.updatePeriod();
        this.pulse2.lengthEnable = (v & 0x40) !== 0;
        if (v & 0x80) this.pulse2.trigger();
        break;

      // ---- wave ----
      case 0x1a:
        this.wave.dacEnabled = (v & 0x80) !== 0;
        if (!this.wave.dacEnabled) this.wave.enabled = false;
        break;
      case 0x1b:
        this.wave.length = 256 - v;
        break;
      case 0x1c:
        this.wave.level = (v >> 5) & 0x03;
        break;
      case 0x1d:
        this.wave.freq = (this.wave.freq & 0x700) | v;
        this.wave.updatePeriod();
        break;
      case 0x1e:
        this.wave.freq = (this.wave.freq & 0xff) | ((v & 0x07) << 8);
        this.wave.updatePeriod();
        this.wave.lengthEnable = (v & 0x40) !== 0;
        if (v & 0x80) this.wave.trigger();
        break;

      // ---- noise ----
      case 0x20:
        this.noise.length = 64 - (v & 0x3f);
        break;
      case 0x21:
        this.noise.envVolume = (v >> 4) & 0x0f;
        this.noise.envIncrease = (v & 0x08) !== 0;
        this.noise.envPeriod = v & 0x07;
        this.noise.dacEnabled = (v & 0xf8) !== 0;
        if (!this.noise.dacEnabled) this.noise.enabled = false;
        break;
      case 0x22:
        this.noise.shift = (v >> 4) & 0x0f;
        this.noise.width = (v >> 3) & 1;
        this.noise.divisor = v & 0x07;
        this.noise.updatePeriod();
        break;
      case 0x23:
        this.noise.lengthEnable = (v & 0x40) !== 0;
        if (v & 0x80) this.noise.trigger();
        break;

      default:
        break;
    }
  }

  // --- clocking ---
  tickMC() {
    const t = 4;
    this.frameTimer += t;
    if (this.frameTimer >= 8192) {
      this.frameTimer -= 8192;
      this.stepFrameSequencer();
    }
    this.pulse1.tick(t);
    this.pulse2.tick(t);
    this.wave.tick(t);
    this.noise.tick(t);

    this.sampleAcc += t;
    if (this.sampleAcc >= this.samplePeriod) {
      this.sampleAcc -= this.samplePeriod;
      this.emitSample();
    }
  }

  stepFrameSequencer() {
    const step = this.frameStep;
    if (step === 0 || step === 4) {
      this.clockLengths();
    }
    if (step === 2 || step === 6) {
      this.clockLengths();
      this.pulse1.clockSweep();
    }
    if (step === 7) {
      this.clockEnvelopes();
    }
    this.frameStep = (step + 1) & 7;
  }

  clockLengths() {
    this.pulse1.clockLength();
    this.pulse2.clockLength();
    this.wave.clockLength();
    this.noise.clockLength();
  }

  clockEnvelopes() {
    this.pulse1.clockEnvelope();
    this.pulse2.clockEnvelope();
    this.noise.clockEnvelope();
  }

  emitSample() {
    if (!this.powered) {
      this.onSample?.(0, 0);
      return;
    }
    const nr50 = this.io[0x24];
    const nr51 = this.io[0x25];
    const leftVol = ((nr50 >> 4) & 0x07) + 1;
    const rightVol = (nr50 & 0x07) + 1;

    let left = 0;
    let right = 0;
    const chans = [this.pulse1, this.pulse2, this.wave, this.noise];
    for (let i = 0; i < 4; i++) {
      const out = chans[i].output;
      if (out === 0) continue;
      if (nr51 & (1 << i)) right += out;
      if (nr51 & (1 << (i + 4))) left += out;
    }

    // 4 channels x 0..15, then master volume 1..8.
    let l = (left / 15) * (leftVol / 8) * 0.25;
    let r = (right / 15) * (rightVol / 8) * 0.25;

    // DC blocker, since the DAC outputs a unipolar 0..15 level.
    const yl = l - this.prevL + this.dcL * 0.999;
    const yr = r - this.prevR + this.dcR * 0.999;
    this.prevL = l;
    this.prevR = r;
    this.dcL = yl;
    this.dcR = yr;

    this.onSample?.(clamp(yl, -1, 1), clamp(yr, -1, 1));
  }

  saveState() {
    const pick = (obj, keys) => {
      const out = {};
      for (const k of keys) out[k] = obj[k];
      return out;
    };
    const pulseKeys = [
      'enabled', 'dacEnabled', 'duty', 'dutyPos', 'freq', 'period', 'timer',
      'length', 'lengthEnable', 'volume', 'envVolume', 'envTimer', 'envPeriod',
      'envIncrease', 'sweepPeriod', 'sweepDir', 'sweepShift', 'sweepTimer',
      'sweepEnabled', 'sweepShadow',
    ];
    return {
      waveRam: Array.from(this.waveRam),
      powered: this.powered,
      frameTimer: this.frameTimer,
      frameStep: this.frameStep,
      sampleAcc: this.sampleAcc,
      io10to26: Array.from(this.io.slice(0x10, 0x27)),
      pulse1: pick(this.pulse1, pulseKeys),
      pulse2: pick(this.pulse2, pulseKeys),
      wave: pick(this.wave, [
        'enabled', 'dacEnabled', 'freq', 'period', 'timer', 'pos', 'length',
        'lengthEnable', 'level',
      ]),
      noise: pick(this.noise, [
        'enabled', 'dacEnabled', 'period', 'timer', 'lfsr', 'width', 'divisor',
        'shift', 'length', 'lengthEnable', 'volume', 'envVolume', 'envTimer',
        'envPeriod', 'envIncrease',
      ]),
    };
  }

  loadState(s) {
    if (!s) return;
    if (s.waveRam) this.waveRam.set(s.waveRam);
    this.powered = !!s.powered;
    this.frameTimer = s.frameTimer ?? 0;
    this.frameStep = s.frameStep ?? 0;
    this.sampleAcc = s.sampleAcc ?? 0;
    if (s.io10to26) this.io.set(s.io10to26, 0x10);
    const restore = (target, src) => {
      if (!src) return;
      for (const k of Object.keys(src)) if (k in target) target[k] = src[k];
    };
    restore(this.pulse1, s.pulse1);
    restore(this.pulse2, s.pulse2);
    restore(this.wave, s.wave);
    restore(this.noise, s.noise);
  }
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}