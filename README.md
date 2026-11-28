# cw-decoder

Decodes CW (morse) from live receiver audio in the browser. Built for an Icom IC-756PROII feeding audio into a Mac, but any rig or audio source works.

## Run it

```
npm install
npm run dev
```

Open the local link in Chrome. Chrome is the one to use: Safari does not fully turn off its mic processing even when asked, and that processing eats steady tones.

Pick the input, press **Start**. Or drop a recording on the page, or use **Open file**, to decode it.

## What it does

- Decodes the strongest keyed signal and shows it big, with the dits and dahs of the letter coming in shown live.
- **On the band**: every other station gets its own lane with tone, speed and text. Click one to follow it.
- **Heard**: callsigns pulled out of everything copied, with how often and where. Click one to look it up on QRZ.
- Every character gets a confidence. Unsure ones show dimmed, and words that look like noise (lone E and T, E/I mush, pileup junk) get cleared. **Hide noise** off shows everything.
- Skips steady carriers and birdies, ignores clicks and static crashes, and ignores a nearby station leaking in.
- Remembers the input you picked.

## Recording samples

Real audio is what the decoder gets tuned on.

- **Record** starts the mic if needed and records until you press it again. Up to 5 minutes.
- **Save last 60 s** grabs the last minute after the fact, handy right after it botches something.

On the local dev server both save straight into `samples/`. Anywhere else they download. Run them through the decoder with:

```
npm run decode samples/*.wav
```

## Using the Mac mic

Holding a headphone up to the built in mic works for now.

- macOS Control Center, Mic Mode: set it to **Standard**. Voice Isolation and Wide Spectrum will filter the tone out.
- Keep the headphone close and the room quiet. Turn the radio down if the meter says clipping.
- A good signal shows up as a bright line on the waterfall and the tone readout settles near your CW pitch.

## How it works

```
audio -> tone finder (FFT) -> mix down + boxcar filter -> envelope
      -> squelch + slicer (key up/down) -> timing -> morse lookup -> text
```

All of it runs in an AudioWorklet so the UI can not stall it. The decoder in `src/decode` has no DOM in it and runs in node for the tests.

- Finds the strongest steady tone between 300 and 1200 Hz. Click the waterfall or use the arrow keys on it to pick a tone by hand.
- Learns the speed (5 to 50 wpm) from the last couple dozen marks. While learning a new signal it records the audio, then runs it through again once the speed is known so the first characters come out right.
- Squelch compares envelope energy to the noise floor measured off the spectrum, so it stays quiet on noise alone and does not print junk after a station stops.
- Two reference channels 200 Hz either side of the tone. CW is narrow, clicks and static crashes are not, so anything that lights up the sides too does not key it. A lone blip or two after a quiet spell is dropped.

## Tests

```
npm test        # full suite
npm run bench   # error rate per test case, handy when tuning
```

Synthetic CW with noise, fading, sloppy timing, weighting and speed changes. Current numbers, character error rate, SNR in 2.5 kHz:

| Condition | CER |
| --- | --- |
| Clean, 5 to 50 wpm | 0% |
| 0 dB | under 1% |
| -3 dB | about 6% |
| -6 dB | about 20% |
| 6 dB with 15 dB fades | about 6% |

Plan and notes in [docs/PLAN.md](docs/PLAN.md).
