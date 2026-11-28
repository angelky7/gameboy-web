// Timer / divider (DIV, TIMA, TMA, TAC).

export class Timer {
  constructor(bus) {
    this.bus = bus;
    this.div = 0xabcc; // internal 16-bit counter; the visible DIV is its high byte
    this.tima = 0;
    this.tma = 0;
    this.tac = 0;
    this.overflowDelay = 0;
    this.reloadValue = 0;
  }

  reset() {
    this.div = 0xabcc;
    this.tima = 0;
    this.tma = 0;
    this.tac = 0;
    this.overflowDelay = 0;
  }

  get divByte() {
    return (this.div >> 8) & 0xff;
  }

  // Which DIV bit drives TIMA for the current TAC setting.
  tacBit(tac) {
    switch (tac & 0x03) {
      case 0: return 9;  // 4096 Hz
      case 1: return 3;  // 262144 Hz
      case 2: return 5;  // 65536 Hz
      default: return 7; // 16384 Hz
    }
  }

  // Called once per M-cycle (4 T-cycles).
  tick() {
    const oldDiv = this.div;
    this.div = (this.div + 4) & 0xffff;
    this.checkEdge(oldDiv, this.div);

    if (this.overflowDelay > 0) {
      this.overflowDelay -= 4;
      if (this.overflowDelay <= 0) {
        this.tima = this.reloadValue & 0xff;
        this.overflowDelay = 0;
      }
    }
  }

  checkEdge(oldDiv, newDiv) {
    if (!(this.tac & 0x04)) return;
    const bit = this.tacBit(this.tac);
    const oldBit = (oldDiv >> bit) & 1;
    const newBit = (newDiv >> bit) & 1;
    if (oldBit === 1 && newBit === 0) this.incrementTima();
  }

  incrementTima() {
    if (this.overflowDelay > 0) return;
    this.tima = (this.tima + 1) & 0xff;
    if (this.tima === 0) {
      this.overflowDelay = 4; // reload happens one M-cycle later
      this.reloadValue = this.tma;
      this.bus.requestInterrupt(2);
    }
  }

  writeDiv() {
    const oldDiv = this.div;
    this.div = 0;
    // A DIV reset can produce a falling edge on the TIMA input.
    if (this.tac & 0x04) {
      const bit = this.tacBit(this.tac);
      if ((oldDiv >> bit) & 1) this.incrementTima();
    }
  }

  writeTac(v) {
    const oldBit = this.tac & 0x04;
    this.tac = v & 0xff;
    // Enabling the timer with the selected bit already high can cause an increment.
    if (!oldBit && (this.tac & 0x04)) {
      const bit = this.tacBit(this.tac);
      if ((this.div >> bit) & 1) this.incrementTima();
    }
  }

  saveState() {
    return {
      div: this.div, tima: this.tima, tma: this.tma, tac: this.tac,
      overflowDelay: this.overflowDelay, reloadValue: this.reloadValue,
    };
  }

  loadState(s) {
    if (!s) return;
    this.div = s.div ?? 0;
    this.tima = s.tima ?? 0;
    this.tma = s.tma ?? 0;
    this.tac = s.tac ?? 0;
    this.overflowDelay = s.overflowDelay ?? 0;
    this.reloadValue = s.reloadValue ?? 0;
  }
}