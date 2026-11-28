// AudioWorklet processor: pulls interleaved stereo chunks posted from the
// emulator thread and feeds the graph. Chunks are small (one video frame) so a
// plain queue is enough; if the emulator falls behind we output silence.

class GBAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.offset = 0;
    this.gain = 1;
    this.underruns = 0;
    this.port.onmessage = (event) => {
      const msg = event.data;
      if (msg.type === 'samples') {
        this.queue.push(msg.samples);
        // Never let latency grow without bound.
        while (this.queue.length > 40) this.queue.shift();
      } else if (msg.type === 'gain') {
        this.gain = msg.value;
      } else if (msg.type === 'flush') {
        this.queue.length = 0;
        this.offset = 0;
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const left = out[0];
    const right = out.length > 1 ? out[1] : out[0];
    const frames = left.length;

    for (let i = 0; i < frames; i++) {
      let l = 0;
      let r = 0;
      if (this.queue.length > 0) {
        const chunk = this.queue[0];
        if (this.offset + 1 < chunk.length) {
          l = chunk[this.offset];
          r = chunk[this.offset + 1];
          this.offset += 2;
          if (this.offset >= chunk.length) {
            this.queue.shift();
            this.offset = 0;
          }
        } else {
          this.queue.shift();
          this.offset = 0;
        }
      } else {
        if (i === 0) this.underruns++;
        if (this.underruns > 0 && this.underruns % 200 === 0) {
          this.port.postMessage({ type: 'underrun', count: this.underruns });
        }
      }
      left[i] = l * this.gain;
      right[i] = r * this.gain;
    }
    return true;
  }
}

registerProcessor('gb-audio', GBAudioProcessor);