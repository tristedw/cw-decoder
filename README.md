# CW Decoder

Decodes morse code (CW) from radio audio, live in the browser. Built for copying contests off an Icom IC-756PROII, but anything that makes a CW tone works: a rig into the line in, a headphone held up to a laptop mic, or a recording.

**Live:** [tristedw.ca/cw-decoder](https://tristedw.ca/cw-decoder/)

Made by Tristan Edwards, VE7TXK.

## What it does

- **Copies the strongest station** and shows it big, with the dits and dahs of the letter coming in drawn live.
- **Decodes the whole band at once.** Every other keyed signal gets its own lane with its tone, speed and text. Click a lane to follow that station.
- **Follows contest pileups.** Works out who is running from CQ TEST, then logs each QSO as it happens: the caller, the exchange each way (cut numbers like TT1 included), dupes, the stations still calling, and the QSO rate. Export the log as ADIF for logging software or as CSV.
- **Heard list.** Every callsign copied, with country, how sure it is that the call is real (it builds up with every clean copy), how many times and when. Click one to see every QSO it was part of, or look it up on QRZ. Calls that came through with the start clipped off (E7NW, XE7NW) get folded into the full call once it is copied cleanly.
- **Plain English tab.** The same copy, a line per transmission, with the shorthand spelled out: 5NN becomes 599, TU becomes thank you, cut numbers become digits, calls get their country. Hover or tap any of it to see why it is sent that way, plus a running guess at what is going on, like who is running and who they are working.
- **Labels the waterfall.** Calls show up on the spectrum at the tone they were copied on, like a skimmer. Click a label to follow that station.
- **Beam headings.** Put in your grid square and each call gets a heading and distance.
- **Watch list.** Flag calls or prefixes (VE7NW, 9Y4\*) and new countries as they come in, with an optional chirp and a notification when the tab is in the background.
- **Stays quiet when there is no CW.** Talking in the room, knocks, typing, fans and hum, music and receiver noise pumping with the AGC all decode to nothing. A mark has to switch on and off like a key (sharp edges, dropping down to the noise in between), and a word only goes out when the marks and gaps around it fit dit, dah and one unit timing. `npm run quiet` checks this against a set of non-CW audio and expects zero characters.
- **Follows speed changes on the spot.** When the keying stops fitting the speed in use but still splits cleanly into dits and dahs, it jumps to the new speed and decodes the words it was unsure of over again.
- **Finds the speed down in the noise.** On a weak signal the first speed it learns can come from noise blips and be way off. It double checks against the last few seconds of audio by trying a run of speeds and keeping the one the keying fits best, and won't print until the two agree. If nothing came out at the wrong speed it goes back over that audio at the right one.
- **Knows what it is unsure of.** Each character gets a confidence from its signal strength and how cleanly its marks were timed. Unsure ones show dimmed, and words that look like noise (lone E and T, E/I mush, pileup junk) are cleared before they reach the screen. Hide noise off shows everything.
- **Decodes recordings.** Drop a WAV, MP3 or M4A on the page.
- **Records samples.** Record, or save the last 60 seconds after the fact, straight to a WAV.
- **Installs as an app** and works offline after the first visit, so it still runs at a field day with no signal.
- **Works on phones**, and nothing leaves the device. No server, no accounts, no tracking.

## How it works

```
audio -> tone finder (FFT) -> mixers + boxcar filters -> squelch + slicer
      -> timing and speed -> character decode -> word filter -> text
                                                            -> contest tracker
```

Everything runs in an AudioWorklet so the page never stalls it. The decoder in `src/decode` has no DOM in it and runs in node for the tests.

- **Tone finder.** Picks keyed signals out of the spectrum. Steady carriers and birdies are skipped since they never drop to the noise floor between elements. Noise is measured locally around each tone, mic audio is far from flat.
- **Detector.** Mixes the tone down with a rotating phasor and runs a boxcar sized to the sending speed. A phase locked loop follows the station's carrier, and once it has a steady lock only the part of the output lined up with that phase is used. That halves the noise and drops the bias a plain magnitude has near the noise floor, which is where most of the weak signal gain comes from. Reference channels either side catch broadband clicks and static crashes, channels at the filter's first null catch a nearby station leaking in, and after a handoff between stations the one just left gets its own channel.
- **Squelch.** Envelope energy over a centered window against the noise floor from the FFT, calibrated so pure noise reads 1.0.
- **Slicer.** Averages the level while key down and key up and puts the threshold between them, which holds up in noise and through fading far better than peak trackers. Where the key goes down moves with how strong the station is: low for a strong one so a weaker caller right after it is not clipped, high for a weak one so dips in the noise do not break marks up. When it goes back over recorded audio it already knows the level the marks come in at, so noise ahead of the first mark does not key it. Tracks the level of the station being followed so weak callers and noise in the gaps score low.
- **Timing.** Splits recent marks into dit and dah clusters with medians, so blips and stretched elements do not drag the speed around. While learning a new signal it records the audio, then runs it through again once the speed is known so the first letters come out right. A rhythm check holds back words whose marks and gaps do not fit dit, dah and unit timing, and when the keying stops fitting but splits cleanly at a new speed it switches and decodes those words again. Before anything prints the speed gets checked by a search over the recorded audio: it mixes the tone down once, then for each speed from 50 down to 5 wpm smooths it with a filter sized for that speed and scores how well the marks land on dits and dahs and the gaps on one and three units. The live check reruns every second for a few seconds after learning, and any time the rhythm falls apart.
- **Character decode.** Any read that is not clearly sure goes up against the other readings noise could have made of the same marks: a mark flipped, two marks merged that a dip split, a weak blip dropped, or a split at a gap that was nearly a letter gap. Each costs how sure the overruled marks were plus a small penalty for rare letters, and the cheapest wins.
- **Contest tracker.** Matches words to stations by tone and by the order of a QSO, since callers often sit within a few Hz of the run station.

## Accuracy

Synthetic test set, character error rate, SNR in 2.5 kHz:

| Condition | CER |
| --- | --- |
| Clean, 5 to 50 wpm | 0% |
| 0 dB | 0% |
| -3 dB | 0% |
| -6 dB | about 5% |
| -9 dB | about 45% |
| 6 dB with 15 dB fades | about 7% |
| 0 dB with 10 dB fades | about 18% |
| Hand sent timing, heavy weighting | 0 to 2% |
| Sloppy fist, 20% timing slop | about 12% |
| Talking, knocks, hum, music, AGC noise, no CW at all | 0 characters |

`npm run weak` and `npm run quiet` run the weak signal and no CW sets. `npm run weak:wide` runs a bigger weak set over 12 seeds at 12 to 30 wpm, with sloppy keying mixed in. `npx tsx scripts/calls.ts` runs a pileup set, callers coming back right after the run station, and counts how often the call comes through whole.

From v1.3 to v1.4 on those sets: -6 dB went from 19% to 6% errors, -9 dB from 54% to 38%, 0 dB with fades from 20% to 13%, sloppy keying from 17% to 12%, and whole calls in the pileup set from 207 to 226 out of 280 with a third of the junk words.

`npm run web` checks against audio from outside the project: W1AW code practice MP3s with their published text from the [ARRL code practice page](https://www.arrl.org/code-practice-files), clean and with noise mixed in, plus public domain speech and music from Wikimedia Commons that should decode to nothing. Convert them to 48 kHz mono WAV in `samples/web` (`w1aw_20.wav` next to `w1aw_20.txt`, `nocw_*.wav`). Last run, on v1.3:

| W1AW | Clean | 0 dB | -6 dB |
| --- | --- | --- | --- |
| 13 wpm | 0.4% | 0.4% | 11% |
| 20 wpm | 2.4% | 1.2% | 16% |
| 30 wpm | 0.0% | 0.1% | 25% |
| 40 wpm | 0.1% | 1.2% | 39% |

Five speech and music recordings, none of them CW: one false character in total. Then tuned against real CQ WW CW pileups off the air.

## Run it

```
npm install
npm run dev
```

Open the local link in Chrome. Safari keeps some of its mic processing on even when asked not to, and that processing eats steady tones. On a Mac mic, set Mic Mode to Standard.

```
npm test                          # test suite
npm run bench                     # error rate per synthetic case
npm run weak:wide                 # weak, fading and sloppy signals over 12 seeds
npm run decode samples/*.wav      # decode recordings from the command line
npm run build                     # static build in dist/
```

On the dev server, recordings save straight into `samples/`. Everywhere else they download.

`samples/cw-20261128-151141.wav` is a real clip off the air, WH7T running a CQ WW pileup, picked up by holding headphones up to a laptop mic. Drop it on the page or run `npm run decode` on it to see what the decoder makes of it.

## Stack

TypeScript, Vite, Web Audio with an AudioWorklet, Vitest. No framework, no runtime dependencies.

## License

All rights reserved. Copyright Tristan Edwards, VE7TXK.
