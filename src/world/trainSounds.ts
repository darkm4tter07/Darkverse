// What one hears in a metro train: the wheels, louder and brighter the faster it goes, and two notes before the doors shut.
// Made by the browser's sound system, no sound files. Numbers: data/config/landmarks.json → trains → closeUp → ride.

import { landmarks } from '../config/worldConfig';
import { audioContext, noiseSource } from '../player/vehicleSounds';

const { doorChime, rolling } = landmarks.trains.closeUp.ride;

export function chimeOfDoors(): void {
  const context = audioContext();
  doorChime.hz.forEach((hz, note) => {
    const startsAt = context.currentTime + note * doorChime.noteSeconds;
    const tone = new OscillatorNode(context, { type: 'sine', frequency: hz });
    const loudness = new GainNode(context, { gain: 0 });
    loudness.gain.setValueAtTime(doorChime.volume, startsAt);
    // It dies away like a bell.
    loudness.gain.setTargetAtTime(0, startsAt, doorChime.noteSeconds / 2);
    tone.connect(loudness).connect(context.destination);
    tone.start(startsAt);
    tone.stop(startsAt + doorChime.noteSeconds * 4);
  });
}

let wheels: { noise: AudioBufferSourceNode; filter: BiquadFilterNode; loudness: GainNode } | null = null;

/** `speedShare`: 0 standing to 1 at full speed; null = nobody is in a train. Call every frame. */
export function rollWheels(speedShare: number | null): void {
  if (speedShare === null) {
    wheels?.noise.stop();
    wheels?.loudness.disconnect();
    wheels = null;
    return;
  }
  const context = audioContext();
  if (!wheels) {
    const noise = noiseSource(context);
    const filter = new BiquadFilterNode(context, { type: 'lowpass', frequency: rolling.cutoffHz.standing });
    const loudness = new GainNode(context, { gain: 0 });
    noise.connect(filter).connect(loudness).connect(context.destination);
    noise.start();
    wheels = { noise, filter, loudness };
  }
  const { standing, topSpeed } = rolling.cutoffHz;
  wheels.filter.frequency.setTargetAtTime(standing + (topSpeed - standing) * speedShare, context.currentTime, rolling.followsWithinSeconds);
  wheels.loudness.gain.setTargetAtTime(rolling.volume * speedShare, context.currentTime, rolling.followsWithinSeconds);
}
