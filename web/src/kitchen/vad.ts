import { dbfsToLinear, rmsInt16 } from "./pcm";

export interface VadOptions {
  /** Sustained speech needed before we call it a barge-in. */
  minSpeechMs?: number;
  /** How far above the running noise floor speech must be. */
  floorRatio?: number;
  /** Absolute gate: never trigger below this level. */
  absoluteDbfs?: number;
  /** Frames used to learn the noise floor before triggering is allowed. */
  warmupFrames?: number;
}

/**
 * Simple energy voice-activity detector for barge-in. Feed it every 20 ms mic frame.
 * `push` returns true once per burst of speech that lasted >= minSpeechMs while `canTrigger`.
 */
export class EnergyVad {
  private floor = 0;
  private seen = 0;
  private speechMs = 0;
  private quietFrames = 0;
  private armed = true;
  private readonly minSpeechMs: number;
  private readonly floorRatio: number;
  private readonly gate: number;
  private readonly warmup: number;

  constructor(opts: VadOptions = {}) {
    this.minSpeechMs = opts.minSpeechMs ?? 250;
    this.floorRatio = opts.floorRatio ?? 3;
    this.gate = dbfsToLinear(opts.absoluteDbfs ?? -38);
    this.warmup = opts.warmupFrames ?? 10;
  }

  get noiseFloor(): number {
    return this.floor;
  }

  threshold(): number {
    return Math.max(this.floor * this.floorRatio, this.gate);
  }

  reset(): void {
    this.floor = 0;
    this.seen = 0;
    this.speechMs = 0;
    this.quietFrames = 0;
    this.armed = true;
  }

  push(frame: Int16Array, canTrigger: boolean): boolean {
    return this.pushLevel(rmsInt16(frame), frame.length / 16, canTrigger);
  }

  pushLevel(rms: number, frameMs: number, canTrigger: boolean): boolean {
    // Learn the floor: quickly down, slowly up; much more slowly while loud.
    if (this.seen < this.warmup) {
      this.floor = this.seen === 0 ? rms : this.floor + (rms - this.floor) / (this.seen + 1);
      this.seen++;
      return false;
    }
    if (rms < this.floor) this.floor += 0.2 * (rms - this.floor);
    else if (rms < this.floor * 2) this.floor += 0.02 * (rms - this.floor);
    else this.floor += 0.001 * (rms - this.floor);
    this.floor = Math.max(this.floor, 1e-5);

    const loud = rms > this.threshold();
    if (loud) {
      this.quietFrames = 0;
      this.speechMs += frameMs;
    } else {
      this.quietFrames++;
      if (this.quietFrames > 2) this.speechMs = 0; // tolerate a short gap between syllables
      if (this.quietFrames > 10) this.armed = true;
    }
    if (!canTrigger) {
      this.speechMs = 0;
      return false;
    }
    if (this.armed && this.speechMs >= this.minSpeechMs) {
      this.armed = false;
      this.speechMs = 0;
      return true;
    }
    return false;
  }
}
