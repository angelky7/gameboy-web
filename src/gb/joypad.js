// Joypad: 8 buttons, two 4-bit groups selected through P1 (0xFF00).

export const BUTTONS = ['right', 'left', 'up', 'down', 'a', 'b', 'select', 'start'];

const BUTTON_MASKS = {
  right: 0x01, left: 0x02, up: 0x04, down: 0x08,
  a: 0x10, b: 0x20, select: 0x40, start: 0x80,
};

export class Joypad {
  constructor(bus) {
    this.bus = bus;
    this.dpadPressed = 0x00;   // 0 = pressed for these bits
    this.buttonPressed = 0x00;
    this.select = 0x30;        // bits 4/5: 0 means that group is selected
    this.previousLines = 0x30;
  }

  reset() {
    this.dpadPressed = 0;
    this.buttonPressed = 0;
    this.select = 0x30;
    this.previousLines = 0x30;
  }

  // Set pressed state for one button name.
  setButton(name, pressed) {
    const mask = BUTTON_MASKS[name];
    if (!mask) return;
    const isDpad = mask < 0x10;
    const before = this.lines();
    if (isDpad) this.dpadPressed = pressed ? (this.dpadPressed | mask) : (this.dpadPressed & ~mask);
    else this.buttonPressed = pressed ? (this.buttonPressed | mask) : (this.buttonPressed & ~mask);
    const after = this.lines();
    // Joypad interrupt fires on a high-to-low transition of any selected line.
    if ((before & ~after) !== 0) this.bus.requestInterrupt(4);
    this.previousLines = after;
  }

  // The low nibble as the CPU sees it, given the current selection.
  lines() {
    let low = 0x0f;
    if (!(this.select & 0x10)) low &= ~(this.dpadPressed & 0x0f);
    if (!(this.select & 0x20)) low &= ~((this.buttonPressed >> 4) & 0x0f);
    return low & 0x0f;
  }

  read() {
    return 0xc0 | (this.select & 0x30) | this.lines();
  }

  write(v) {
    this.select = v & 0x30;
  }

  // Any pressed button at all (used to wake up from STOP).
  anyPressed() {
    return (this.dpadPressed | this.buttonPressed) !== 0;
  }

  saveState() {
    return { dpadPressed: this.dpadPressed, buttonPressed: this.buttonPressed, select: this.select };
  }

  loadState(s) {
    if (!s) return;
    this.dpadPressed = s.dpadPressed ?? 0;
    this.buttonPressed = s.buttonPressed ?? 0;
    this.select = s.select ?? 0x30;
  }
}