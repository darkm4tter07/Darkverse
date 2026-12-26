// Keeps the game smooth on any computer: when it draws too few frames a second it takes the next step of a list
// (less sharp first, then one camera effect after another), and goes back up when there is time to spare.
// The steps are in data/config/scene.json → graphics → keepSmooth. The player's own Graphics level is the most it goes up to.

import { scene as sceneSettings } from '../config/worldConfig';
import { graphicsLevel } from './graphicsPreferences';

const rules = sceneSettings.graphics.keepSmooth;

let stepsTaken = 0;
let secondsWatched = 0;
let framesSeen = 0;
let smoothSeconds = 0;
/** Going back up only to come down again would make the picture pulse, so after a failed try it waits longer. */
let waitBeforeTryingUp = rules.tryBetterAfterSeconds;
let wentUpLast = false;
let longFramesInARow = 0;
/** The most frames a second seen so far: a screen that shows only 50 or 30 never gets to smoothFramesPerSecond. */
let bestFramesPerSecond = 0;
let framesPerSecondBeforeSteps = 0;
/** After all steps brought nothing: only worse than this is worth trying them again. */
let stepsHelpBelow = Infinity;
let secondsSinceGivingUp = 0;
let tryStepsAgainAfterSeconds = rules.tryStepsAgainAfterSeconds;

/** What is drawn right now: the player's level, less what the steps take away. */
export function graphicsNow(): { pixelRatio: number; shadowsEveryFrames: number; drawnAtMostPeople: number; groundDepth: boolean; camera: ReturnType<typeof graphicsLevel>['camera'] } {
  const level = graphicsLevel();
  const { sharpnessShare, shadowsEveryFrames, peopleShare, groundDepth, camera } = stepsTaken === 0 ? { sharpnessShare: 1, shadowsEveryFrames: 1, peopleShare: 1, groundDepth: true, camera: {} } : rules.steps[stepsTaken - 1];
  const fullPixelRatio = Math.min(window.devicePixelRatio, level.maxPixelRatio);
  return {
    // On a dense screen half the dots are hardly missed; on an ordinary one everything would be a smear.
    pixelRatio: Math.max(fullPixelRatio * sharpnessShare, Math.min(fullPixelRatio, rules.neverBelowPixelRatio)),
    shadowsEveryFrames: Math.max(level.shadowsEveryFrames, shadowsEveryFrames),
    // People cost the processor more than anything else.
    groundDepth: groundDepth !== false,
    drawnAtMostPeople: Math.round(level.drawnAtMostPeople * peopleShare),
    camera: {
      cornerShade: level.camera.cornerShade && camera.cornerShade !== false,
      hazeSteps: Math.min(level.camera.hazeSteps, camera.hazeSteps ?? Infinity),
      mirrors: level.camera.mirrors && camera.mirrors !== false,
      motionBlur: level.camera.motionBlur && camera.motionBlur !== false,
    },
  };
}

/** The player picked another level: start again from its best. */
export function startSmoothAgain(): void {
  stepsTaken = 0;
  smoothSeconds = 0;
  secondsWatched = 0;
  framesSeen = 0;
  waitBeforeTryingUp = rules.tryBetterAfterSeconds;
  wentUpLast = false;
  bestFramesPerSecond = 0;
  stepsHelpBelow = Infinity;
  tryStepsAgainAfterSeconds = rules.tryStepsAgainAfterSeconds;
}

/** Call once a frame while the world is being drawn and has finished loading. True when a step was taken, so the sharpness has to be set anew. */
export function keepSmooth(secondsSinceLastFrame: number): boolean {
  // Behind another tab or window the browser lets the page draw about once a second. That is not a slow computer.
  if (document.hidden || secondsSinceLastFrame > rules.behindAnotherTabSeconds) {
    secondsWatched = framesSeen = longFramesInARow = 0;
    return false;
  }
  // A single hitch says nothing about how fast this computer is; one long frame after another says it all.
  longFramesInARow = secondsSinceLastFrame > rules.hitchSeconds ? longFramesInARow + 1 : 0;
  if (longFramesInARow > 0 && longFramesInARow < rules.hitchesThatCount) return false;
  secondsWatched += secondsSinceLastFrame;
  framesSeen += 1;
  if (secondsWatched < rules.lookEverySeconds) return false;
  const framesPerSecond = framesSeen / secondsWatched;
  bestFramesPerSecond = Math.max(bestFramesPerSecond, framesPerSecond);
  const smoothFrom = Math.min(rules.smoothFramesPerSecond, Math.max(rules.tooFewFramesPerSecond, bestFramesPerSecond * rules.asGoodAsBestShare));
  smoothSeconds = framesPerSecond >= smoothFrom ? smoothSeconds + secondsWatched : 0;
  // What was slow then need not be slow now: another street, another program closed.
  secondsSinceGivingUp += secondsWatched;
  if (secondsSinceGivingUp > tryStepsAgainAfterSeconds) stepsHelpBelow = Infinity;
  // The last step up has lasted, so the next one need not wait longer than usual.
  if (wentUpLast && smoothSeconds >= rules.tryBetterAfterSeconds) waitBeforeTryingUp = rules.tryBetterAfterSeconds;
  secondsWatched = 0;
  framesSeen = 0;

  if (framesPerSecond < rules.tooFewFramesPerSecond && stepsTaken === rules.steps.length && framesPerSecond < framesPerSecondBeforeSteps * rules.stepsHelpedShare) {
    // It is not the drawing that is slow (a screen held at 30, a busy processor): then rather the full picture.
    stepsTaken = 0;
    stepsHelpBelow = framesPerSecond * rules.tryStepsAgainBelowShare;
    secondsSinceGivingUp = 0;
    // Every try makes the picture coarse for a while, so each time it waits longer.
    tryStepsAgainAfterSeconds *= 2;
    return true;
  }
  if (framesPerSecond < Math.min(rules.tooFewFramesPerSecond, stepsHelpBelow) && stepsTaken < rules.steps.length) {
    if (stepsTaken === 0) framesPerSecondBeforeSteps = framesPerSecond;
    // Far too slow: two steps at once, or it would take the whole title screen to get there.
    const isFarTooSlow = framesPerSecond < rules.tooFewFramesPerSecond * rules.twoStepsBelowShare;
    stepsTaken = Math.min(rules.steps.length, stepsTaken + (isFarTooSlow ? 2 : 1));
    if (wentUpLast) waitBeforeTryingUp *= 2;
    wentUpLast = false;
    return true;
  }
  if (stepsTaken > 0 && smoothSeconds >= waitBeforeTryingUp) {
    stepsTaken -= 1;
    smoothSeconds = 0;
    wentUpLast = true;
    return true;
  }
  return false;
}
