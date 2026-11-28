# Plan

## Goal

Take raw receive audio from the IC-756PROII, decode CW in real time, show the text. Should cope with real band conditions: QSB, QRM, sloppy fists, speed changes mid QSO.

## Not doing (for now)

- Transmit / keying
- Rig control (CI-V)
- Other modes (RTTY, FT8, etc)
- Multi signal decode across the passband. One signal at a time first.

## Audio in

The 756PROII has no USB audio, so it is analog only.

Radio side options:
- ACC(1) pin 5, fixed level AF out. Best choice, not affected by the AF gain knob. Check pinout in the manual before wiring.
- PHONES jack or EXT SP. Works, but level follows the volume knob.

Mac side: the 3.5mm jack on a MacBook is headphone out plus headset mic (TRRS). It is not a line in. Two ways to get audio in:
- TRRS breakout cable into the mic contact. Mono, mic level, so radio audio needs to be turned way down or padded or it will clip.
- USB audio adapter with a mic/line input. Cleaner, cheap, recommended.

For now: no cable at all. Hold a headphone up to the built in Mac mic and decode off that. Room noise and mic processing make it worse than a wired feed, but it is enough to build and test against. In macOS, make sure Mic Mode is set to Standard, Voice Isolation will eat the tone.

App just asks for an input device, so any of these work.

## Stack

- TypeScript + Vite, static site, no backend
- Web Audio: getUserMedia with echoCancellation, noiseSuppression and autoGainControl all off
- DSP in an AudioWorklet so the UI never stalls the audio thread
- Vitest for the DSP and decoder tests
- Poppins for UI

Why web: runs on macOS in Chrome or Safari today, zero install, and can be wrapped with Tauri later if a real app is wanted. Decoder core has no DOM deps so it can be reused anywhere.

## Pipeline

```
mic/line in -> worklet -> tone finder -> narrow filter -> envelope
            -> threshold (key up/down) -> timing -> morse lookup -> text
```

1. Tone finder. FFT over roughly 300 to 1200 Hz, pick the strongest stable peak. User can also click the waterfall to lock a tone. Radio CW pitch default is 600 Hz.
2. Narrow filter. Goertzel or biquad bandpass centered on the tone, around 50 to 100 Hz wide, width scales with speed.
3. Envelope. Magnitude, smoothed over a few ms.
4. Threshold. Tracks noise floor and signal peak separately, threshold sits between them, with hysteresis so noise does not chatter the key state. This is what handles QSB.
5. Timing. Collect mark and space durations. Estimate dit length from a running histogram of marks (two clusters, dit and dah). Classify: mark < 2 dits is a dit, else dah. Space < 2 dits is inside a character, < 5 is a character gap, more is a word gap. Range 5 to 50 wpm.
6. Lookup. Letters, numbers, punctuation, prosigns (AR, SK, BT, KN). Unknown pattern prints a placeholder.

## UI

- Waterfall with tone marker, click to tune
- Envelope scope with the threshold line drawn on it
- Decoded text, scrolling, copy and clear
- WPM, tone freq, SNR readouts
- Input device picker and level meter with clip warning
- Controls: auto/manual tone, filter width, auto/manual speed

## Layout

```
src/
  dsp/        goertzel, filter, envelope, threshold
  decode/     timing, morse table, decoder state machine
  audio/      input device, worklet glue
  ui/         waterfall, scope, text, controls
  worklet/    processor entry
test/
  synth.ts    cw generator: speed, tone, noise, qsb, timing jitter
  fixtures/   real off air wav recordings
```

## Testing

Synth generates known text as CW audio with adjustable SNR, fading and timing slop. Tests run it through the full pipeline and score character error rate. Real recordings from the radio get added as fixtures once the audio path works.

## Milestones

1. Done. Scaffold, audio input, level meter, waterfall.
2. Done. Synth and decoder core with tests.
3. Done. Live decode in the worklet, text on screen, test signal mode.
4. Done. Auto tone and auto speed tracking.
5. Next. Tune against real off air recordings from the radio, save some as test fixtures.
6. UI polish, settings saved locally.
7. Maybe: Tauri wrapper, multi signal decode, CI-V.

## Decoder notes

What got learned tuning against the synth:

- Peak and floor trackers for the threshold fall apart in noise, they chase spikes and dips. Averaging the level while key down and while key up works much better.
- The space average has to be slow to rise or a mark the key missed gets soaked into it and the slicer never recovers.
- A slow peak tracker holds the threshold too high in a fade. Only use it to get started on a new signal.
- The squelch needs a reference that does not come from the envelope itself. Noise floor off the FFT, converted to expected envelope power for the current filter length, works and calibrates to about 1.0 on pure noise.
- Noise blips can run the speed estimate away (short blips, lower dit, shorter filter, more blips). Fixed with a glitch filter tied to the dit length, a 10 ms floor, medians in the clustering and dropping marks way under the typical length.
- Filter sized from the old speed smears a faster sender's gaps shut. Learning uses a short fixed filter, then the recorded audio is run again with the real one.
- Filter at 0.55 of a unit is the best trade between noise and following speed changes.

Research:
- Chrome turns off all mic processing with echoCancellation false. Safari keeps some of it (WebKit bug 192932), so Chrome is the browser for this.
- Hand sent element ranges from the hpsdr / xdemorse docs: dit 0.5 to 2 units, char gap 2 to 4, word gap over 4.

## Decided

- Browser tab is fine, no native app for now
- Audio path for now is headphone held to the Mac mic. Wired later.

## Open questions

- Log decoded text to a file or just on screen
