import { synthCw } from '../src/synth/cw';
import { decode } from '../test/helpers';
for (const snr of [12, 6, 3, 0])
  for (const lead of [1, 3])
    console.log(snr, lead, '|', decode(synthCw('TU WH7T 5NN 3 TU WH7T', { wpm: 28, snrDb: snr, leadS: lead, tailS: 2, seed: 5 })));
