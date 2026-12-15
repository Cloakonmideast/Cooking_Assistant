// Pure PCM helpers shared by the AudioWorklet and the tests. No DOM, no Web Audio.

/** Streaming box-filter decimator: averages every input sample that falls in an output window. */
export class Downsampler {
  private readonly ratio: number;
  private windowLeft: number;
  private acc = 0;

  constructor(inRate: number, outRate: number) {
    this.ratio = inRate / outRate;
    this.windowLeft = this.ratio;
  }

  /** Feed one block; returns the output samples completed by it (floats, -1..1). */
  push(input: Float32Array): Float32Array {
    const out = new Float32Array(Math.ceil(input.length / this.ratio) + 2);
    let n = 0;
    for (let i = 0; i < input.length; i++) {
      const x = input[i] ?? 0;
      let remain = 1;
      while (remain > 1e-9) {
        if (remain < this.windowLeft - 1e-9) {
          this.acc += x * remain;
          this.windowLeft -= remain;
          remain = 0;
        } else {
          this.acc += x * this.windowLeft;
          remain -= this.windowLeft;
          if (n < out.length) out[n++] = this.acc / this.ratio;
          this.acc = 0;
          this.windowLeft = this.ratio;
        }
      }
    }
    return out.subarray(0, n);
  }
}

export function floatToInt16(sample: number): number {
  const s = Math.max(-1, Math.min(1, sample));
  return Math.round(s < 0 ? s * 0x8000 : s * 0x7fff);
}

/** Collects float samples into fixed-size Int16 frames (default 320 = 20 ms at 16 kHz). */
export class FrameAssembler {
  private buf: Int16Array;
  private fill = 0;

  constructor(
    private readonly frameSamples = 320,
    private readonly onFrame: (frame: Int16Array) => void,
  ) {
    this.buf = new Int16Array(frameSamples);
  }

  push(samples: Float32Array): void {
    for (let i = 0; i < samples.length; i++) {
      this.buf[this.fill++] = floatToInt16(samples[i] ?? 0);
      if (this.fill === this.frameSamples) {
        const frame = this.buf;
        this.buf = new Int16Array(this.frameSamples);
        this.fill = 0;
        this.onFrame(frame);
      }
    }
  }
}

/** Root-mean-square level of a PCM16 frame, normalised to 0..1. */
export function rmsInt16(frame: Int16Array): number {
  if (frame.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < frame.length; i++) {
    const v = (frame[i] ?? 0) / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / frame.length);
}

export function dbfsToLinear(db: number): number {
  return Math.pow(10, db / 20);
}
