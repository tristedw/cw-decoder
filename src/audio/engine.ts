import processorUrl from '../worklet/processor.ts?worker&url';
import type { FromWorklet, ToWorklet, Update } from '../worklet/messages';

// Owns the AudioContext. The input feeds the analyser for the waterfall and
// the worklet that does the decoding.
export class Engine {
  readonly analyser: AnalyserNode;
  onUpdate: (u: Update) => void = () => {};
  // the browser kept some of its voice processing on, which eats steady tones
  processed = false;

  private node: AudioWorkletNode;
  private source: AudioNode | null = null;
  private stream: MediaStream | null = null;
  private speaker: GainNode;
  // called when a file finishes playing
  onEnded: () => void = () => {};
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

    // files get played out loud so you can follow along, the mic never does
    this.speaker = ctx.createGain();
    this.speaker.gain.value = 0;
    this.speaker.connect(ctx.destination);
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
    const off = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    };
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        ...off,
        channelCount: 1,
        // older Android Chrome only listens to its own names for these,
        // and newer Chrome has voice isolation on top
        advanced: [
          { googEchoCancellation: false, googNoiseSuppression: false, googAutoGainControl: false, googHighpassFilter: false },
          { voiceIsolation: false },
        ] as unknown as MediaTrackConstraintSet[],
      },
    });
    // phones sometimes hand back a track with processing still on. ask again
    // on the track itself, which some of them do honour
    const track = stream.getAudioTracks()[0];
    const got = track?.getSettings() as MediaTrackSettings & { voiceIsolation?: boolean };
    this.processed = !!(got && (got.noiseSuppression || got.echoCancellation || got.autoGainControl || got.voiceIsolation));
    if (track && this.processed) {
      try {
        await track.applyConstraints(off);
        const again = track.getSettings();
        this.processed = !!(again.noiseSuppression || again.echoCancellation || again.autoGainControl);
      } catch {
        // stays processed, the caller can say so
      }
    }
    this.attach(this.ctx.createMediaStreamSource(stream));
    this.stream = stream;
    this.speaker.gain.value = 0;
    return stream.getAudioTracks()[0]?.getSettings().deviceId;
  }

  async decodeFile(file: File): Promise<AudioBuffer> {
    return this.ctx.decodeAudioData(await file.arrayBuffer());
  }

  // plays a recording through the decoder in real time
  useBuffer(buf: AudioBuffer) {
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.onended = () => {
      if (this.source === src) this.onEnded();
    };
    this.attach(src);
    src.connect(this.speaker);
    this.speaker.gain.value = 0.7;
    src.start();
  }

  private attach(src: AudioNode) {
    this.detach();
    src.connect(this.analyser);
    src.connect(this.node);
    this.source = src;
    this.send({ type: 'reset' });
  }

  detach() {
    const src = this.source;
    this.source = null;
    if (src instanceof AudioBufferSourceNode) {
      try {
        src.stop();
      } catch {
        // never started or already done
      }
    }
    src?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }
}
