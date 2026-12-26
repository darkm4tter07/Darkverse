// Vehicle sounds, made by the browser's sound system: no sound files needed.
// Every number comes from data/config/driving.json → vehicles → engine and horn.
//
// Engine: a low square wave firing at the putt-putt rate gives the "phat-phat" beats;
// noise gated by the same wave adds the metallic rattle; a low-pass filter softens it
// at idle and opens up as speed rises, which is what makes it sound rougher when fast.

import type { DrivingConfig } from '../schema/configSchemas';

type EngineSettings = NonNullable<DrivingConfig['vehicles'][string]['engine']>;
type HornSettings = DrivingConfig['vehicles'][string]['horn'];
type ThudSettings = DrivingConfig['bumps']['thud'];

let audio: AudioContext | null = null;

/** Browsers only allow sound after the player has pressed something; every caller here follows a key or tap. */
export function audioContext(): AudioContext {
  audio ??= new AudioContext();
  // A tab in the background may have suspended it.
  if (audio.state === 'suspended') void audio.resume();
  return audio;
}

interface RunningEngine {
  settings: EngineSettings;
  beats: OscillatorNode;
  filter: BiquadFilterNode;
  volume: GainNode;
  stopAll(atTime: number): void;
}
let running: RunningEngine | null = null;

/** One second of white noise, looped, as the raw material for the rattle. */
export function noiseSource(context: AudioContext): AudioBufferSourceNode {
  const buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  return source;
}

/** Starts this vehicle's engine; `engine` is null for things with none, like a handcart. */
export function startEngine(engine: EngineSettings | null): void {
  stopEngine();
  if (!engine) return;
  const context = audioContext();
  const now = context.currentTime;

  const beats = context.createOscillator();
  beats.type = 'square';
  beats.frequency.value = engine.firesPerSecond.idle;

  // The rattle: noise around one pitch, switched on and off by the same beats.
  const noise = noiseSource(context);
  const rattlePitch = context.createBiquadFilter();
  rattlePitch.type = 'bandpass';
  rattlePitch.frequency.value = engine.rattleHz;
  const rattleGate = context.createGain();
  // The square wave swings -1..1; added to a base of 0.5 at half strength, the gate opens and shuts 0..1.
  rattleGate.gain.value = 0.5;
  const gateDepth = context.createGain();
  gateDepth.gain.value = 0.5;
  beats.connect(gateDepth).connect(rattleGate.gain);
  const rattleLevel = context.createGain();
  rattleLevel.gain.value = engine.rattleShare;
  noise.connect(rattlePitch).connect(rattleGate).connect(rattleLevel);

  const beatLevel = context.createGain();
  beatLevel.gain.value = 1 - engine.rattleShare;
  beats.connect(beatLevel);

  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = engine.rumbleCutoffHz.idle;
  const volume = context.createGain();
  volume.gain.setValueAtTime(0, now);
  volume.gain.linearRampToValueAtTime(engine.volume.idle, now + engine.startSeconds);

  beatLevel.connect(filter);
  rattleLevel.connect(filter);
  filter.connect(volume).connect(context.destination);
  beats.start(now);
  noise.start(now);

  running = {
    settings: engine,
    beats,
    filter,
    volume,
    stopAll(atTime) {
      beats.stop(atTime);
      noise.stop(atTime);
    },
  };
}

/**
 * Follows the driving: `speedShare` is 0 standing to 1 at top speed (either direction),
 * `throttle` 0 to 1 while the accelerator is pressed.
 */
export function updateEngine(speedShare: number, throttle: number): void {
  if (!running || !audio) return;
  const engine = running.settings;
  const now = audio.currentTime;
  const between = (range: { idle: number; topSpeed: number }) => range.idle + (range.topSpeed - range.idle) * speedShare;
  // setTargetAtTime glides to the new value, so speed changes don't make the sound jump or click.
  running.beats.frequency.setTargetAtTime(between(engine.firesPerSecond) + engine.throttleBoostFiresPerSecond * throttle, now, engine.smoothingSeconds);
  running.filter.frequency.setTargetAtTime(between(engine.rumbleCutoffHz), now, engine.smoothingSeconds);
  running.volume.gain.setTargetAtTime(between(engine.volume), now, engine.smoothingSeconds);
}

export function stopEngine(): void {
  if (!running || !audio) return;
  const now = audio.currentTime;
  const fadeSeconds = running.settings.stopSeconds;
  running.volume.gain.cancelScheduledValues(now);
  running.volume.gain.setValueAtTime(running.volume.gain.value, now);
  running.volume.gain.linearRampToValueAtTime(0, now + fadeSeconds);
  running.stopAll(now + fadeSeconds + 0.05);
  running = null;
}

/** `loudnessShare` below 1 is for a horn heard from a distance. */
export function soundHorn(horn: HornSettings, loudnessShare = 1): void {
  const context = audioContext();
  const { frequenciesHz, waveform, beepSeconds, gapSeconds, beeps } = horn;
  const volume = horn.volume * loudnessShare;
  const start = context.currentTime;
  for (let beep = 0; beep < beeps; beep++) {
    const beepStart = start + beep * (beepSeconds + gapSeconds);
    const loudness = context.createGain();
    loudness.gain.setValueAtTime(0, beepStart);
    // A few milliseconds of fade in and out stops the beep from clicking.
    loudness.gain.linearRampToValueAtTime(volume, beepStart + 0.01);
    loudness.gain.setValueAtTime(volume, beepStart + beepSeconds - 0.02);
    loudness.gain.linearRampToValueAtTime(0, beepStart + beepSeconds);
    loudness.connect(context.destination);
    // A real horn is usually two notes at once.
    for (const frequency of frequenciesHz) {
      const tone = context.createOscillator();
      tone.type = waveform;
      tone.frequency.value = frequency;
      tone.connect(loudness);
      tone.start(beepStart);
      tone.stop(beepStart + beepSeconds);
    }
  }
}

/** The thump of tyres hitting a breaker or a pothole: a low tone that drops and dies away. */
export function soundThud(thud: ThudSettings, loudnessShare: number): void {
  const context = audioContext();
  const start = context.currentTime;
  const tone = context.createOscillator();
  tone.type = 'sine';
  tone.frequency.setValueAtTime(thud.frequencyHz.start, start);
  tone.frequency.exponentialRampToValueAtTime(thud.frequencyHz.end, start + thud.seconds);
  const loudness = context.createGain();
  loudness.gain.setValueAtTime(thud.volume * loudnessShare, start);
  // Fades to (almost) nothing; an exponential fade can't reach exactly zero.
  loudness.gain.exponentialRampToValueAtTime(0.001, start + thud.seconds);
  tone.connect(loudness).connect(context.destination);
  tone.start(start);
  tone.stop(start + thud.seconds);
}
