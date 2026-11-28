import processorUrl from '../worklet/processor.ts?worker&url';
import type { FromWorklet, ToWorklet, Update } from '../worklet/messages';

// Owns the AudioContext. The input feeds the analyser for the waterfall and
// the worklet that does the decoding.
export class Engine {
  readonly analyser: AnalyserNode;
  onUpdate: (u: Update) => void = () => {};

  private node: AudioWorkletNode;
  private source: AudioNode | null = null;
  private stream: MediaStream | null = null;
  private waiting = new Map<number, (s: Float32Array) => void>();
  private nextId = 1;

  private constructor(readonly ctx: AudioContext) {
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.analyser.smoothingTimeConstant = 0;

    this.node = new AudioWorkletNode(ctx, 'cw-decoder', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    this.node.port.onmessage = (e: MessageEvent<FromWorklet>) => {
      const m = e.data;
      if (m.type === 'update') this.onUpdate(m);
      else if (m.type === 'dump') {
        this.waiting.get(m.id)?.(m.samples);
        this.waiting.delete(m.id);
      }
    };

    // the worklet has to reach the destination or some browsers stop
    // pulling audio through it. silent gain so nothing is heard
    const sink = ctx.createGain();
    sink.gain.value = 0;
    this.node.connect(sink).connect(ctx.destination);
  }

  static async create(): Promise<Engine> {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule(processorUrl);
    return new Engine(ctx);
  }

  get sampleRate() {
    return this.ctx.sampleRate;
  }

  send(m: ToWorklet) {
    this.node.port.postMessage(m);
  }

  // raw input the worklet has been holding, up to the last 60 s
  dump(): Promise<Float32Array> {
    return this.ask((id) => ({ type: 'dump', id }));
  }

  record() {
    this.send({ type: 'record' });
  }

  stopRecord(): Promise<Float32Array> {
    return this.ask((id) => ({ type: 'stopRecord', id }));
  }

  private ask(make: (id: number) => ToWorklet): Promise<Float32Array> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.send(make(id));
    });
  }

  // browser voice processing treats a steady tone as noise and eats it, so
  // all of it gets turned off
  async useMic(deviceId?: string): Promise<string | undefined> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });
    this.detach();
    const src = this.ctx.createMediaStreamSource(stream);
    src.connect(this.analyser);
    src.connect(this.node);
    this.source = src;
    this.stream = stream;
    this.send({ type: 'reset' });
    return stream.getAudioTracks()[0]?.getSettings().deviceId;
  }

  detach() {
    this.source?.disconnect();
    this.source = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }
}
