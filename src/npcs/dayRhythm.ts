// The day's rhythm: what share of the people and of the traffic is out at each hour of the game
// clock (npc-types.json → shareOutByHour, traffic.json → dayRhythm). Everyone has a fixed place
// in the queue, so the first ones out in the morning are the same people every day.

export interface ShareAtHour {
  hour: number;
  share: number;
}

/** The share out at an hour of the day: on the straight line between the two listed hours it falls between, going round midnight. */
export function shareOutAt(sharesByHour: readonly ShareAtHour[], hour: number): number {
  const laterIndex = sharesByHour.findIndex((entry) => entry.hour > hour);
  // Past the last listed hour, or before the first: between the last entry of one day and the first of the next.
  const later = sharesByHour[laterIndex === -1 ? 0 : laterIndex];
  const earlier = sharesByHour[laterIndex <= 0 ? sharesByHour.length - 1 : laterIndex - 1];
  const hoursApart = (later.hour - earlier.hour + 24) % 24 || 24;
  const shareOfWay = ((hour - earlier.hour + 24) % 24) / hoursApart;
  return earlier.share + (later.share - earlier.share) * shareOfWay;
}

/**
 * A fixed number from 0 to 1 for the nth person or vehicle: they are out while the hour's share
 * is above it. Steps of the golden ratio spread evenly however many there are, and unlike a
 * random number they leave everyone's seeded random numbers for walking and driving untouched.
 */
export function placeInQueue(number: number): number {
  const goldenRatioStep = 0.6180339887;
  return (number * goldenRatioStep) % 1;
}
