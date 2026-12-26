// The sound of a street dog, made by the browser's sound system like the vehicles' (player/vehicleSounds.ts): no sound files.
// Numbers: data/config/street-animals.json → kinds → bark.

import { audioContext, noiseSource } from '../player/vehicleSounds';
import type { StreetAnimalKind } from '../schema/storySchemas';

type BarkSettings = NonNullable<StreetAnimalKind['bark']>;

/** One "woof": a rough tone that jumps up and drops, with a breath of noise in it. `pitchHz` is this dog's own voice. */
export function soundBark(bark: BarkSettings, pitchHz: number, loudnessShare: number): void {
  const context = audioContext();
  const start = context.currentTime;
  const end = start + bark.seconds;

  const throat = context.createOscillator();
  throat.type = 'sawtooth';
  throat.frequency.setValueAtTime(pitchHz, start);
  throat.frequency.linearRampToValueAtTime(pitchHz * bark.risesTimes, start + bark.seconds * bark.risesForShare);
  throat.frequency.exponentialRampToValueAtTime(pitchHz * bark.dropsToShare, end);
  const breath = noiseSource(context);
  const breathLoudness = context.createGain();
  breathLoudness.gain.value = bark.breathShare;

  // The mouth: only what is near one pitch gets out.
  const mouth = context.createBiquadFilter();
  mouth.type = 'bandpass';
  mouth.frequency.value = bark.mouthHz;
  mouth.Q.value = bark.mouthSharpness;
  const loudness = context.createGain();
  loudness.gain.setValueAtTime(0.0001, start);
  loudness.gain.exponentialRampToValueAtTime(bark.volume * loudnessShare, start + bark.startsWithinSeconds);
  // An exponential fade can't reach exactly zero.
  loudness.gain.exponentialRampToValueAtTime(0.0001, end);

  throat.connect(mouth);
  breath.connect(breathLoudness).connect(mouth);
  mouth.connect(loudness).connect(context.destination);
  for (const source of [throat, breath]) {
    source.start(start);
    source.stop(end);
  }
}
