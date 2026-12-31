// The beep of a ticket gate that has read a card.

import { landmarks } from '../config/worldConfig';
import { audioContext } from '../player/vehicleSounds';

const { hz, seconds, volume } = landmarks.metroStations.doors.beep;

export function beepOfGate(): void {
  const context = audioContext();
  const now = context.currentTime;
  const tone = new OscillatorNode(context, { type: 'square', frequency: hz });
  const loudness = new GainNode(context, { gain: volume });
  // Off within a moment, not at once: that would click.
  loudness.gain.setTargetAtTime(0, now + seconds, seconds / 8);
  tone.connect(loudness).connect(context.destination);
  tone.start(now);
  tone.stop(now + seconds * 2);
}
