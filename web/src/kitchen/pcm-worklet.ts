// AudioWorklet processor: mic audio at the context's sample rate -> 16 kHz mono Int16,
// posted to the main thread as 20 ms frames (320 samples = 640 bytes).
// Runs inside AudioWorkletGlobalScope, so the globals are declared locally.
import { Downsampler, FrameAssembler } from "./pcm";

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}
declare function registerProcessor(
  name: string,
  ctor: new (options: { processorOptions?: { frameSamples?: number; targetRate?: number } }) => AudioWorkletProcessor & {
    process(inputs: Float32Array[][]): boolean;
  },
): void;

class PcmCaptureProcessor extends AudioWorkletProcessor {
  private readonly down: Downsampler;
  private readonly frames: FrameAssembler;

  constructor(options: { processorOptions?: { frameSamples?: number; targetRate?: number } }) {
    super();
    const targetRate = options.processorOptions?.targetRate ?? 16000;
    const frameSamples = options.processorOptions?.frameSamples ?? 320;
    this.down = new Downsampler(sampleRate, targetRate);
    this.frames = new FrameAssembler(frameSamples, (frame) => {
      this.port.postMessage(frame.buffer, [frame.buffer]);
    });
  }

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (channel && channel.length > 0) this.frames.push(this.down.push(channel));
    return true;
  }
}

registerProcessor("pcm-capture", PcmCaptureProcessor);

export {};
