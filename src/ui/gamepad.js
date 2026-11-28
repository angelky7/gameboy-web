// Gamepad support: brand-aware button mapping for Xbox / PlayStation / Nintendo
// Switch pads, plus left-stick input with hysteresis.
//
// The Gamepad API reports face buttons by *position* in the standard mapping
// (0 = bottom, 1 = right), while Nintendo labels are mirrored (A is on the
// right, B at the bottom). So "GB A" must map to index 1 on a Switch pad and to
// index 0 on an Xbox / PlayStation pad.

const FACE_BY_KIND = {
  nintendo: { a: 1, b: 0 },
  sony: { a: 0, b: 1 },
  xbox: { a: 0, b: 1 },
  generic: { a: 0, b: 1 },
};

const KIND_LABELS = {
  nintendo: 'Nintendo / Switch 手柄',
  sony: 'PlayStation 手柄',
  xbox: 'Xbox 手柄',
  generic: '手柄',
};

// Analogue stick: press at 0.5, release at 0.3, so a resting stick cannot chatter.
const AXIS_ON = 0.5;
const AXIS_OFF = 0.3;

export function detectKind(id = '') {
  const s = String(id).toLowerCase();
  if (/nintendo|switch|joy-?con|pro controller/.test(s)) return 'nintendo';
  if (/dualsense|dualshock|playstation|sony|ps[45]\b/.test(s)) return 'sony';
  if (/xbox|xinput|microsoft/.test(s)) return 'xbox';
  return 'generic';
}

export function padLabel(id = '') {
  const kind = detectKind(id);
  if (kind !== 'generic') return KIND_LABELS[kind];
  const cleaned = String(id).replace(/\(.*?\)/g, '').trim();
  return cleaned || KIND_LABELS.generic;
}

export function describePad(pad) {
  const kind = detectKind(pad && pad.id);
  return {
    label: padLabel(pad && pad.id),
    kind,
    standard: !pad || pad.mapping === 'standard',
  };
}

function isPressed(buttons, index) {
  const button = buttons && buttons[index];
  if (!button) return false;
  return typeof button === 'number' ? button > 0.5 : !!button.pressed;
}

function axisEdge(latch, key, value, positive) {
  const before = !!latch[key];
  const threshold = before ? AXIS_OFF : AXIS_ON;
  const active = positive ? value > threshold : value < -threshold;
  latch[key] = active;
  return active;
}

// Returns a plain object of action -> boolean for one pad.
// `latch` is a per-pad mutable object that keeps the analogue hysteresis state.
export function readPad(pad, { swap = false, analog = true } = {}, latch = {}) {
  const buttons = (pad && pad.buttons) || [];
  const kind = detectKind(pad && pad.id);
  const face = { ...(FACE_BY_KIND[kind] || FACE_BY_KIND.generic) };
  if (swap) {
    const tmp = face.a;
    face.a = face.b;
    face.b = tmp;
  }

  const state = {
    up: false, down: false, left: false, right: false,
    a: isPressed(buttons, face.a),
    b: isPressed(buttons, face.b),
    start: isPressed(buttons, 9),
    select: isPressed(buttons, 8),
  };

  // D-pad as buttons (standard mapping uses 12-15).
  if (buttons.length >= 16) {
    state.up = state.up || isPressed(buttons, 12);
    state.down = state.down || isPressed(buttons, 13);
    state.left = state.left || isPressed(buttons, 14);
    state.right = state.right || isPressed(buttons, 15);
  }

  // Left stick drives the same directions (needed for Joy-Con / pads without a d-pad).
  const axes = (pad && pad.axes) || [];
  if (analog && axes.length >= 2) {
    const x = Number(axes[0]) || 0;
    const y = Number(axes[1]) || 0;
    state.left = state.left || axisEdge(latch, 'left', x, false);
    state.right = state.right || axisEdge(latch, 'right', x, true);
    state.up = state.up || axisEdge(latch, 'up', y, false);
    state.down = state.down || axisEdge(latch, 'down', y, true);
  }

  return state;
}

// Merge the state of every connected pad (any pad can press any button).
export function mergePads(pads, options = {}, latches = new Map()) {
  const merged = {};
  const list = [];
  for (const pad of pads || []) {
    if (!pad) continue;
    list.push(pad);
    let latch = latches.get(pad.index);
    if (!latch) {
      latch = {};
      latches.set(pad.index, latch);
    }
    const state = readPad(pad, options, latch);
    for (const [action, pressed] of Object.entries(state)) {
      if (pressed) merged[action] = true;
    }
  }
  return { merged, pads: list };
}

export { KIND_LABELS };