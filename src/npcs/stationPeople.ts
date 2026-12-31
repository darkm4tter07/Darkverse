// The passengers of a metro station, while the player is there: in from the street, in line for the security check, some to
// the ticket machine, through a ticket gate, up to the platform and into the train; and those who get off, the other way.
// In the train they sit down or hold on, and ride along with the player until their own stop.
// They keep to lines laid out beforehand, so nobody has to look for a way. The guards and the clerks stay where they are.
// Numbers: data/config/landmarks.json → metroStations → people. What a station is made of: world/metroStationShape.ts.

import * as THREE from 'three';
import { landmarks, npcSpawns, npcTypes } from '../config/worldConfig';
import { graphicsNow } from '../game/frameRateKeeper';
import { buildCharacterFigure, type CharacterFigure } from '../player/characterModel';
import { compassHeading } from '../world/flyoverShape';
import { rectangle } from '../world/geometry';
import type { StationForPeople } from '../world/metroStationShape';
import type { MovingParts } from '../world/movingParts';
import type { WorldPoint } from '../world/projection';
import { SeededRandom } from '../world/seededRandom';
import { carAt, carSeats, floorOfCar, hasNose, intoCar, nearestDoorTo, sideOf, spotOfSeat, standingSpots, type CarSeat } from '../world/trainInside';
import type { CloseTrain } from '../world/trains';
import { directionOfHeading, headingDifference } from '../world/viewAngles';
import { randomLooksOf } from './crowd';
import { shareOutAt } from './dayRhythm';

const { people: rules, escalatorMetresPerSecond, platformUpMetres, island, trainDoors } = landmarks.metroStations;
const { crowd: crowdRules, drawing: drawingRules } = npcSpawns;

type End = 1 | -1;
/** What somebody does once they are at a spot. `ride`: the escalator takes them there. */
type Doing = 'walk' | 'queue' | 'search' | 'tickets' | 'gate' | 'ride' | 'leaveHall' | 'train' | 'board' | 'gone';
interface Step {
  at: THREE.Vector3;
  does: Doing;
}

interface Figure {
  figure: CharacterFigure;
  heightShare: number;
  position: THREE.Vector3;
  headingDegrees: number;
  seconds: number;
  effortShown: number;
  stridePhase: number;
}

interface Passenger extends Figure {
  pace: number;
  steps: Step[];
  next: number;
  waitSeconds: number;
  /** They have begun with what there is to do at the spot. */
  isBusy: boolean;
  line: Line | null;
  side: End;
  doorAlong: number;
  secondsBlocked: number;
  ride: Ride | null;
}

/** Somebody in a train. Spots and ways are measured in their car. */
interface Ride {
  trainId: string;
  car: number;
  at: THREE.Vector3;
  way: THREE.Vector3[];
  seat: CarSeat | null;
  headingInCar: number;
  /** At so many more stops they stay in. */
  stopsLeft: number;
  isGettingOff: boolean;
}

/** One of the two security checks. */
interface Line {
  end: End;
  waiting: Passenger[];
  searched: Passenger | 'player' | null;
  guard: Figure;
}

/** Where the player is, for those who stand in line with them. */
export interface PlayerInStation extends WorldPoint {
  y: number;
  isOnFoot: boolean;
  /** The seat they have in a train. */
  seat: { trainId: string; car: number; number: number } | null;
}

// Not game decisions: how near is there, and when somebody stops waiting for whoever is in the way.
const THERE_METRES = 0.12;
const PASSING_METRES = 0.35;
const PUSHES_THROUGH_AFTER_SECONDS = 2.5;
const SAME_FLOOR_METRES = 1.5;
const TURN_DEGREES_PER_SECOND = 300;
const MIDDLE_ACROSS_METRES = 7.4;

const metresBetween = (one: WorldPoint, other: WorldPoint) => Math.hypot(one.x - other.x, one.z - other.z);

export class StationPeople {
  private at: StationForPeople | null = null;
  private moving: MovingParts | null = null;
  private passengers: Passenger[] = [];
  private lines: Line[] = [];
  private clerks: Figure[] = [];
  private readonly toCome: Array<() => void> = [];
  /** Trains whose passengers for this station are in them, and stops at which they got off. */
  private readonly filled = new Set<string>();
  private readonly emptied = new Set<string>();
  private random = new SeededRandom('metro');
  private nextInSeconds = 0;
  /** How busy it is at this hour. */
  private shareNow = 1;
  private playerSearchedSeconds = 0;

  constructor(private readonly scene: THREE.Scene) {}

  /** Whether the guard is busy with the player. */
  get isPlayerSearched(): boolean {
    return this.lines.some(({ searched }) => searched === 'player') && this.playerSearchedSeconds < rules.search.playerSeconds;
  }

  update(secondsPassed: number, here: { forPeople: StationForPeople; moving: MovingParts } | null, player: PlayerInStation, hourOfDay: number, trains: CloseTrain[]): void {
    this.trains = trains;
    this.playersSeat = player.seat;
    if (here?.forPeople.key !== this.at?.key || here?.moving !== this.moving) this.goTo(here);
    if (!this.at || !this.moving) {
      for (const passenger of [...this.passengers]) this.rideTrain(passenger, secondsPassed);
      return;
    }
    this.useTrains(player);
    this.searchThePlayer(player, secondsPassed);

    this.shareNow = shareOutAt(rules.shareByHour, hourOfDay);
    const atMost = Math.round(Math.min(rules.atMost, graphicsNow().drawnAtMostPeople * rules.shareOfDrawnPeople) * this.shareNow);
    this.nextInSeconds -= secondsPassed;
    if (this.nextInSeconds <= 0 && this.at.ways.length > 0) {
      this.nextInSeconds = this.random.between(rules.everySeconds.min, rules.everySeconds.max);
      if (this.passengers.filter(({ ride }) => !ride).length + this.toCome.length < atMost * rules.alreadyThereShare) this.toCome.push(() => this.add(this.wayIn(), 0));
    }
    // A few a frame: many at once would be a jerk.
    const isRoom = () => this.passengers.filter(({ ride }) => !ride).length < atMost;
    for (const come of this.toCome.splice(0, drawingRules.newPeoplePerFrame)) if (isRoom()) come();

    for (const passenger of [...this.passengers]) this.move(passenger, secondsPassed, player);
    for (const { guard, searched } of this.lines) this.stand(guard, secondsPassed, searched !== null);
    for (const clerk of this.clerks) this.stand(clerk, secondsPassed, false);
  }

  /** For the player to bump into. */
  outlines(near: WorldPoint & { y: number }): WorldPoint[][] {
    const REACH_METRES = 2;
    return [...this.passengers, ...this.lines.map(({ guard }) => guard)]
      .filter(({ position }) => metresBetween(position, near) < REACH_METRES && Math.abs(position.y - near.y) < SAME_FLOOR_METRES)
      .map(({ position }) => rectangle(position, 0, crowdRules.bodyWidthMetres, crowdRules.bodyWidthMetres));
  }

  // ---- Coming and going ----

  private goTo(here: { forPeople: StationForPeople; moving: MovingParts } | null): void {
    // Those in a train go on to where they want to go.
    const [riding, left] = [this.passengers.filter(({ ride }) => ride), this.passengers.filter(({ ride }) => !ride)];
    for (const { figure } of [...left, ...this.clerks, ...this.lines.map(({ guard }) => guard)]) this.scene.remove(figure.group);
    [this.passengers, this.lines, this.clerks] = [riding, [], []];
    this.toCome.length = 0;
    this.emptied.clear();
    for (const trainId of this.filled) if (!this.trains.some(({ id }) => id === trainId)) this.filled.delete(trainId);
    [this.at, this.moving] = [here?.forPeople ?? null, here?.moving ?? null];
    if (!here) return;
    this.random = new SeededRandom(`${npcSpawns.seed}:${here.forPeople.key}`);
    this.lines = ([1, -1] as const).map((end) => ({ end, waiting: [], searched: null, guard: this.figureAt(rules.search.guardType, this.inHall(end, rules.search.guardAt), this.inHall(end, rules.search.at)) }));
    const { clerkAt, clerkType } = rules.tickets;
    this.clerks = ([1, -1] as const).map((end) => this.figureAt(clerkType, this.inHall(end, clerkAt), this.inHall(end, [clerkAt[0], 0])));
    // The station is not empty when one comes in.
    for (let number = 0; number < rules.atMost * rules.alreadyThereShare; number++) {
      this.toCome.push(() => {
        const steps = here.forPeople.ways.length > 0 ? this.wayIn() : null;
        if (steps) this.add(steps, this.random.next() < 0.5 ? this.stepOf(steps, 'train') : this.stepOf(steps, 'queue'));
      });
    }
  }

  private stepOf({ steps }: { steps: Step[] }, doing: Doing): number {
    return steps.findIndex(({ does }) => does === doing);
  }

  private figureAt(typeId: string, position: THREE.Vector3, facing?: WorldPoint): Figure {
    const { heightShare, names } = npcTypes.types[typeId];
    const figure = buildCharacterFigure(randomLooksOf(typeId, names[0], `${npcSpawns.seed}:metro:${this.random.next()}`), heightShare);
    const made = { figure, heightShare, position: position.clone(), headingDegrees: facing ? compassHeading({ x: facing.x - position.x, z: facing.z - position.z }) : 0, seconds: this.random.between(0, 60), effortShown: 0, stridePhase: 0 };
    this.scene.add(figure.group);
    this.draw(made);
    return made;
  }

  /** `isThereAlready`: the number of the step at which they are found. */
  private add({ steps, side, doorAlong }: Pick<Passenger, 'steps' | 'side' | 'doorAlong'>, isThereAlready: number): void {
    const typeId = this.random.pickWeighted(rules.types.map(({ value }) => value), rules.types.map(({ weight }) => weight));
    const { min, max } = npcTypes.types[typeId].walkMetresPerSecond;
    this.passengers.push({ ...this.figureAt(typeId, steps[isThereAlready].at, steps[isThereAlready + 1]?.at), pace: this.random.between(min, max), steps, next: isThereAlready, waitSeconds: 0, isBusy: false, line: null, side, doorAlong, secondsBlocked: 0, ride: null });
  }

  private remove(passenger: Passenger): void {
    this.scene.remove(passenger.figure.group);
    this.passengers = this.passengers.filter((other) => other !== passenger);
    if (passenger.line) passenger.line.waiting = passenger.line.waiting.filter((other) => other !== passenger);
  }

  // ---- Their ways ----

  private inHall(end: End, [along, across]: readonly [number, number]): THREE.Vector3 {
    return this.at!.placeAt(along * end, this.at!.floorMetres, across);
  }

  private onPlatform(along: number, across: number): THREE.Vector3 {
    return this.at!.placeAt(along, platformUpMetres, across);
  }

  /** `outMetres`: from the edge towards the middle of the platform; below 0 it is over the track. */
  private fromEdge(side: End, outMetres: number): number {
    const { edgeMetres, layout } = this.at!;
    return side * (layout === 'island' ? edgeMetres - outMetres : edgeMetres + outMetres);
  }

  private stairsAcross(side: End, fromMiddleMetres: number): number {
    const { layout, islandStretch } = this.at!;
    return layout === 'island' ? fromMiddleMetres * islandStretch : side * (rules.stairs.middleAcross + fromMiddleMetres);
  }

  private pickDoor(end: End): number {
    return this.random.pick(trainDoors.alongMetres.filter((along) => Math.sign(along) === end));
  }

  private wayIn(): Pick<Passenger, 'steps' | 'side' | 'doorAlong'> {
    const { stairs, gates, search, tickets, platform } = rules;
    const way = this.random.pick(this.at!.ways);
    // To the shorter line, as anybody would.
    const end: End = this.lines[0].waiting.length === this.lines[1].waiting.length ? (this.random.next() < 0.5 ? 1 : -1) : this.lines[0].waiting.length < this.lines[1].waiting.length ? 1 : -1;
    const side: End = this.random.next() < 0.5 ? 1 : -1;
    const doorAlong = this.pickDoor(end);
    const lane = this.random.pick(gates.inAcross);
    const waitAcross = this.fromEdge(side, this.random.between(platform.fromEdgeMetres.min, platform.fromEdgeMetres.max));
    const machine = this.random.pick([-1, 0, 1]) * tickets.machinesApartMetres;
    const toTickets = this.random.next() < tickets.boughtByShare ? [this.inHall(end, [tickets.at[0] + machine, tickets.at[1]])] : [];
    const escalator = this.stairsAcross(side, stairs.escalatorAcross);
    const walk = (at: THREE.Vector3): Step => ({ at, does: 'walk' });
    const upFromStreet = way.up.map((at, index): Step => ({ at, does: index === ESCALATOR_TOP_STEP ? 'ride' : 'walk' }));
    return {
      side,
      doorAlong,
      steps: [
        ...upFromStreet,
        ...this.roundPillars([
          walk(this.at!.placeAt(way.doorAlong, this.at!.floorMetres, way.side * MIDDLE_ACROSS_METRES)),
          { at: this.inHall(end, search.at), does: 'queue' },
          { at: this.inHall(end, search.at), does: 'search' },
          walk(this.inHall(end, search.afterAt)),
          ...toTickets.map((at): Step => ({ at, does: 'tickets' })),
          { at: this.inHall(end, [gates.unpaidAlong, lane]), does: 'gate' },
          walk(this.inHall(end, [gates.paidAlong, lane])),
          walk(this.inHall(end, [stairs.footAlong, escalator])),
        ]),
        { at: this.onPlatform(end * stairs.topAlong, escalator), does: 'ride' },
        walk(this.onPlatform(end * (stairs.topAlong + 1), escalator)),
        { at: this.onPlatform(doorAlong + this.random.pick([-1, 1]) * platform.besideDoorMetres, waitAcross), does: 'train' },
      ],
    };
  }

  private wayOut(side: End, doorAlong: number, shiftMetres: number): Pick<Passenger, 'steps' | 'side' | 'doorAlong'> {
    const { stairs, gates, wayOut, platform } = rules;
    const end: End = doorAlong > 0 ? 1 : -1;
    const way = this.random.pick(this.at!.ways);
    const lane = this.random.pick(gates.outAcross);
    const stairsAt = this.stairsAcross(side, stairs.stairsAcross);
    const walk = (at: THREE.Vector3): Step => ({ at, does: 'walk' });
    const onPlatformAcross = this.fromEdge(side, this.random.between(platform.fromEdgeMetres.min, platform.fromEdgeMetres.max));
    return {
      side,
      doorAlong,
      steps: [
        walk(this.onPlatform(doorAlong + shiftMetres, this.fromEdge(side, -trainDoors.insideMetres))),
        walk(this.onPlatform(doorAlong + shiftMetres, onPlatformAcross)),
        walk(this.onPlatform(end * (stairs.topAlong + 1), onPlatformAcross)),
        walk(this.onPlatform(end * stairs.topAlong, stairsAt)),
        ...this.roundPillars([
          walk(this.inHall(end, [stairs.footAlong, stairsAt])),
          { at: this.inHall(end, [gates.paidAlong, lane]), does: 'gate' },
          walk(this.inHall(end, [gates.unpaidAlong, lane])),
          { at: this.inHall(end, [wayOut.along + 1, wayOut.across]), does: 'leaveHall' },
          walk(this.inHall(end, [wayOut.along - 1, wayOut.across])),
          walk(this.at!.placeAt(way.doorAlong, this.at!.floorMetres, way.side * MIDDLE_ACROSS_METRES)),
        ]),
        ...way.down.map((at, index): Step => ({ at, does: index === way.down.length - 1 ? 'gone' : 'walk' })),
      ],
    };
  }

  /** Where the straight way leads through one of the big pillars in the hall, they go round it. */
  private roundPillars(steps: Step[]): Step[] {
    const CLEAR_METRES = 1.6;
    const pillars = this.at!.pillars.map(({ along, across }) => this.at!.placeAt(along, this.at!.floorMetres, across));
    return steps.flatMap((step, index) => {
      const from = steps[index - 1]?.at;
      if (!from) return [step];
      const [awayX, awayZ] = [step.at.x - from.x, step.at.z - from.z];
      const metres = Math.hypot(awayX, awayZ);
      const round = pillars.flatMap((pillar) => {
        const share = ((pillar.x - from.x) * awayX + (pillar.z - from.z) * awayZ) / (metres * metres || 1);
        if (share <= 0 || share >= 1) return [];
        const nearest = from.clone().lerp(step.at, share);
        const away = metresBetween(nearest, pillar);
        if (away >= CLEAR_METRES) return [];
        // Straight at its middle: to the left of it.
        const out = away > 0.05 ? { x: (nearest.x - pillar.x) / away, z: (nearest.z - pillar.z) / away } : { x: awayZ / metres, z: -awayX / metres };
        return [{ share, at: new THREE.Vector3(pillar.x + out.x * CLEAR_METRES, nearest.y, pillar.z + out.z * CLEAR_METRES), does: 'walk' as const }];
      });
      return [...round.sort((one, other) => one.share - other.share).map(({ at, does }) => ({ at, does })), step];
    });
  }

  // ---- What they do ----

  private move(passenger: Passenger, secondsPassed: number, player: PlayerInStation): void {
    if (passenger.ride) {
      this.rideTrain(passenger, secondsPassed);
      return;
    }
    const step = passenger.steps[passenger.next];
    const target = step.does === 'queue' ? this.placeInLine(passenger, player) : step.at;
    const isRiding = step.does === 'ride';
    const metres = metresBetween(passenger.position, target);
    const isPassingBy = step.does === 'walk' && passenger.next + 1 < passenger.steps.length;
    if (metres > (isPassingBy ? PASSING_METRES : THERE_METRES)) {
      const pace = isRiding ? this.ridingPace(passenger.position, target) : passenger.pace;
      const wanted = Math.min(metres, pace * secondsPassed);
      const way = { x: (target.x - passenger.position.x) / metres, z: (target.z - passenger.position.z) / metres };
      const isFree = isRiding || this.makesWay(passenger, way, player, secondsPassed);
      passenger.secondsBlocked = isFree ? 0 : passenger.secondsBlocked + secondsPassed;
      const goes = isFree || passenger.secondsBlocked > PUSHES_THROUGH_AFTER_SECONDS ? wanted : 0;
      passenger.position.x += way.x * goes;
      passenger.position.z += way.z * goes;
      passenger.position.y += (target.y - passenger.position.y) * (goes / metres);
      this.turnTo(passenger, compassHeading(way), secondsPassed);
      this.animate(passenger, isRiding ? 0 : goes, secondsPassed);
      return;
    }
    this.animate(passenger, 0, secondsPassed);
    if (this.isDone(passenger, step, secondsPassed, player)) {
      passenger.next++;
      passenger.isBusy = false;
      if (passenger.next >= passenger.steps.length) this.remove(passenger);
    }
  }

  private ridingPace(from: THREE.Vector3, to: THREE.Vector3): number {
    const level = metresBetween(from, to);
    return (escalatorMetresPerSecond * level) / (Math.hypot(level, to.y - from.y) || 1);
  }

  /** False while somebody ahead goes the same way or stands; whoever comes towards them is stepped round. */
  private makesWay(passenger: Passenger, way: WorldPoint, player: PlayerInStation, secondsPassed: number): boolean {
    const others = [...this.passengers.filter((other) => other !== passenger), ...(player.isOnFoot ? [{ position: player, next: -1, steps: [] as Step[] }] : [])];
    for (const other of others) {
      const [offX, offZ] = [other.position.x - passenger.position.x, other.position.z - passenger.position.z];
      const metres = Math.hypot(offX, offZ);
      if (metres > rules.apartMetres || Math.abs(other.position.y - passenger.position.y) > SAME_FLOOR_METRES) continue;
      const ahead = offX * way.x + offZ * way.z;
      if (ahead < metres * 0.5) continue;
      const theirTarget = other.steps[other.next]?.at;
      const theyComeCloser = theirTarget && (theirTarget.x - other.position.x) * way.x + (theirTarget.z - other.position.z) * way.z < 0;
      if (!theyComeCloser) return false;
      // Each to their own left, as on the road.
      passenger.position.x += way.z * passenger.pace * 0.6 * secondsPassed;
      passenger.position.z -= way.x * passenger.pace * 0.6 * secondsPassed;
    }
    return true;
  }

  private isDone(passenger: Passenger, { does }: Step, secondsPassed: number, player: PlayerInStation): boolean {
    const { moving } = this;
    const begins = !passenger.isBusy;
    passenger.isBusy = true;
    passenger.waitSeconds -= secondsPassed;
    const waits = (seconds: number) => {
      if (begins) passenger.waitSeconds = seconds;
      return passenger.waitSeconds <= 0;
    };
    const between = ({ min, max }: { min: number; max: number }) => (begins ? this.random.between(min, max) : 0);
    switch (does) {
      case 'queue': {
        const line = passenger.line!;
        const { firstAt, at } = { firstAt: rules.queue.firstAt, at: this.inHall(line.end, rules.search.at) };
        this.turnTo(passenger, compassHeading({ x: at.x - passenger.position.x, z: at.z - passenger.position.z }), secondsPassed);
        const isFirst = line.waiting[0] === passenger && metresBetween(passenger.position, this.inHall(line.end, firstAt)) < PASSING_METRES;
        const isPlayerThere = player.isOnFoot && Math.abs(player.y - at.y) < SAME_FLOOR_METRES && metresBetween(player, at) < rules.search.playerWithinMetres * 2;
        if (!isFirst || line.searched || isPlayerThere) return false;
        line.waiting.shift();
        line.searched = passenger;
        return true;
      }
      case 'search': {
        const line = passenger.line!;
        if (begins) passenger.figure.setPose('searched');
        this.turnTo(passenger, line.guard.headingDegrees + 180, secondsPassed);
        if (!waits(between(rules.search.seconds))) return false;
        passenger.figure.setPose(null);
        moving!.open('check', passenger.position, SAME_FLOOR_METRES);
        [line.searched, passenger.line] = [null, null];
        return true;
      }
      case 'tickets':
        return waits(between(rules.tickets.seconds));
      case 'gate':
        moving!.open('card', passenger.position, rules.gates.along - rules.gates.unpaidAlong + rules.apartMetres);
        return waits(rules.gates.tapSeconds);
      case 'leaveHall':
        moving!.open('exit', passenger.position, SAME_FLOOR_METRES);
        return true;
      case 'train': {
        // Looking at the track, one waits.
        const track = this.onPlatform(passenger.doorAlong, this.fromEdge(passenger.side, -1));
        this.turnTo(passenger, compassHeading({ x: track.x - passenger.position.x, z: track.z - passenger.position.z }), secondsPassed);
        const train = this.trainAt(passenger.side);
        if (!train || !this.isBoarding(train)) return false;
        const doorAlong = passenger.doorAlong + train.shiftMetres;
        passenger.steps = [...passenger.steps.slice(0, passenger.next + 1), { at: this.onPlatform(doorAlong, this.fromEdge(passenger.side, 0.4)), does: 'walk' }, { at: this.onPlatform(doorAlong, this.fromEdge(passenger.side, -trainDoors.insideMetres)), does: 'board' }];
        return true;
      }
      case 'board': {
        const train = this.trainAt(passenger.side);
        if (train) this.getIn(passenger, train);
        return !train;
      }
      default:
        return true;
    }
  }

  private placeInLine(passenger: Passenger, player: PlayerInStation): THREE.Vector3 {
    if (!passenger.line) {
      // Whichever check their next spots belong to.
      passenger.line = this.lines.reduce((nearest, line) => (metresBetween(this.inHall(line.end, rules.search.at), passenger.steps[passenger.next].at) < metresBetween(this.inHall(nearest.end, rules.search.at), passenger.steps[passenger.next].at) ? line : nearest));
      passenger.line.waiting.push(passenger);
    }
    const { waiting, end } = passenger.line;
    const { firstAt: [firstAlong, across], apartMetres, atMost } = rules.queue;
    const placeOf = (number: number) => this.inHall(end, [firstAlong - Math.min(number, atMost) * apartMetres, across]);
    const number = waiting.indexOf(passenger);
    // The player has a place in the line like everybody else.
    const playersPlace = player.isOnFoot && Math.abs(player.y - passenger.position.y) < SAME_FLOOR_METRES ? Array.from({ length: atMost }, (_, place) => place).find((place) => metresBetween(placeOf(place), player) < apartMetres * 0.6) : undefined;
    const isBehindPlayer = playersPlace !== undefined && number >= playersPlace && metresBetween(passenger.position, placeOf(number)) > THERE_METRES * 2;
    return placeOf(isBehindPlayer ? number + 1 : number);
  }

  private searchThePlayer(player: PlayerInStation, secondsPassed: number): void {
    const { at, playerWithinMetres, playerSeconds } = rules.search;
    for (const line of this.lines) {
      const spot = this.inHall(line.end, at);
      const metres = Math.abs(player.y - spot.y) < SAME_FLOOR_METRES && player.isOnFoot ? metresBetween(player, spot) : Infinity;
      if (line.searched === null && metres < playerWithinMetres) [line.searched, this.playerSearchedSeconds] = ['player', 0];
      if (line.searched !== 'player') continue;
      if (metres > playerWithinMetres * 2) line.searched = null;
      else {
        this.playerSearchedSeconds += secondsPassed;
        if (this.playerSearchedSeconds >= playerSeconds) this.moving!.open('check', spot, SAME_FLOOR_METRES);
      }
    }
  }

  // ---- Trains ----

  private trains: CloseTrain[] = [];
  private playersSeat: PlayerInStation['seat'] = null;

  /** Where the others in a train stand, for the player to walk round. */
  standingIn(trainId: string): THREE.Vector3[] {
    return this.passengers.filter(({ ride }) => ride?.trainId === trainId && !ride.seat).map(({ position }) => position);
  }

  isSeatTaken(trainId: string, car: number, seat: CarSeat): boolean {
    const isThis = (other: { trainId: string; car: number; number?: number } | null) => other?.trainId === trainId && other.car === car && other.number === seat.number;
    return isThis(this.playersSeat) || this.passengers.some(({ ride }) => ride?.seat && isThis({ trainId: ride.trainId, car: ride.car, number: ride.seat.number }));
  }

  private isBoarding({ stop }: CloseTrain): boolean {
    if (!stop) return false;
    const { sinceSeconds, leftSeconds } = stop;
    return sinceSeconds > rules.boarding.afterDoorsOpenSeconds && leftSeconds > rules.boarding.notInTheLastSeconds;
  }

  /** The train that stands on one side, and how far its middle is from that of the platform. */
  private trainAt(side: End): (CloseTrain & { shiftMetres: number }) | null {
    const STOPS_WITHIN_METRES = 15;
    const track = this.at!.placeAt(0, 0, this.fromEdge(side, -island.trackToPlatformMetres));
    const along = this.at!.placeAt(1, 0, 0).sub(this.at!.placeAt(0, 0, 0));
    for (const train of this.trains) {
      if (!train.stop) continue;
      const [offX, offZ] = [train.middle.x - track.x, train.middle.z - track.z];
      const shiftMetres = offX * along.x + offZ * along.z;
      if (Math.abs(shiftMetres) < STOPS_WITHIN_METRES && Math.abs(offX * along.z - offZ * along.x) < island.trackToPlatformMetres) return { ...train, shiftMetres };
    }
    return null;
  }

  private getIn(passenger: Passenger, train: CloseTrain): void {
    const car = carAt(train.cars, passenger.position);
    const at = intoCar(passenger.position, train.cars[car]);
    passenger.ride = { trainId: train.id, car, at, ...this.placeInCar(train, car, at.x), stopsLeft: this.random.int(rules.riders.stops.min, rules.riders.stops.max), isGettingOff: false };
    const { ride } = passenger;
    const goal = ride.seat ? spotOfSeat(ride.seat) : ride.way[0];
    // First clear of the door, then along the middle.
    ride.way = [this.inAisle(at.x), this.inAisle(goal.x), goal];
  }

  private inAisle(along: number): THREE.Vector3 {
    return new THREE.Vector3(along, floorOfCar, 0.1);
  }

  /** A seat, if they want one and one near them is free, or else somewhere to hold on. */
  private placeInCar(train: CloseTrain, car: number, near: number): Pick<Ride, 'seat' | 'way' | 'headingInCar'> {
    const nose = hasNose(train.cars, car);
    const isThere = (along: number) => !nose || along < landmarks.trains.closeUp.ride.inside.driverWallMetres - rules.apartMetres;
    const seats = carSeats.filter((seat) => isThere(seat.along) && !this.isSeatTaken(train.id, car, seat)).sort((one, other) => Math.abs(one.along - near) - Math.abs(other.along - near));
    if (seats.length > 0 && this.random.next() < rules.riders.sitsShare) {
      // Not everybody takes the very nearest.
      const seat = seats[this.random.int(0, Math.min(seats.length - 1, carSeats.length / 4))];
      return { seat, way: [], headingInCar: seat.side > 0 ? 0 : 180 };
    }
    const isFree = (spot: THREE.Vector3) => !this.passengers.some(({ ride }) => ride && ride.trainId === train.id && ride.car === car && Math.min(metresBetween(ride.at, spot), ...ride.way.map((goal) => metresBetween(goal, spot))) < rules.apartMetres / 2);
    const spots = standingSpots.filter((spot) => isThere(spot.x) && isFree(spot)).sort((one, other) => Math.abs(one.x - near) - Math.abs(other.x - near));
    const spot = spots[this.random.int(0, Math.min(spots.length - 1, 5))] ?? this.inAisle(near);
    // They look out of the window.
    return { seat: null, way: [spot.clone()], headingInCar: spot.z > 0 ? 180 : 0 };
  }

  private rideTrain(passenger: Passenger, secondsPassed: number): void {
    const ride = passenger.ride!;
    const train = this.trains.find(({ id }) => id === ride.trainId);
    const place = train?.cars[ride.car];
    if (!train || !place) {
      this.remove(passenger);
      return;
    }
    const [goal] = ride.way;
    let goes = 0;
    if (goal) {
      const metres = metresBetween(ride.at, goal);
      goes = Math.min(metres, passenger.pace * secondsPassed);
      if (metres > THERE_METRES) {
        const share = goes / metres;
        ride.headingInCar = compassHeading({ x: goal.x - ride.at.x, z: goal.z - ride.at.z });
        ride.at.lerp(goal, share);
      } else ride.way.shift();
      passenger.figure.setPose(null);
    } else if (ride.isGettingOff) {
      if (this.leaveTrain(passenger, train)) return;
    } else if (ride.seat) {
      ride.at.copy(spotOfSeat(ride.seat));
      ride.headingInCar = ride.seat.side > 0 ? 0 : 180;
      passenger.figure.setPose('resting');
    }
    const isSitting = ride.seat !== null && ride.way.length === 0;
    passenger.position.copy(ride.at).applyMatrix4(place);
    if (isSitting) passenger.position.y += landmarks.trains.closeUp.ride.inside.seatMetres - passenger.figure.hipHeightMetres;
    const facing = directionOfHeading(ride.headingInCar);
    const heading = compassHeading({ x: facing.x * place.elements[0] + facing.z * place.elements[8], z: facing.x * place.elements[2] + facing.z * place.elements[10] });
    // The train may turn as fast as it likes; only they themselves turn slowly.
    if (ride.way.length > 0) this.turnTo(passenger, heading, secondsPassed);
    else passenger.headingDegrees = heading;
    this.animate(passenger, goes, secondsPassed);
  }

  /** Up and to the door that opens on this side. */
  private startGettingOff(passenger: Passenger, train: CloseTrain, towards: WorldPoint): void {
    const ride = passenger.ride!;
    const door = nearestDoorTo(ride.at.x) + this.random.between(-0.25, 0.25);
    const { aisleHalfMetres, wallMetres } = landmarks.trains.closeUp.ride.inside;
    const side = sideOf(train.cars[ride.car], towards);
    if (ride.seat) ride.at.set(ride.seat.along, floorOfCar, (ride.seat.side * aisleHalfMetres) / 2);
    ride.seat = null;
    ride.isGettingOff = true;
    ride.way = [this.inAisle(ride.at.x), this.inAisle(door), new THREE.Vector3(door, floorOfCar, side * wallMetres * 0.6)];
  }

  /** Through the door, from where they walk like everybody on the platform. False if it is too late for that. */
  private leaveTrain(passenger: Passenger, train: CloseTrain): boolean {
    const ride = passenger.ride!;
    const side = ([1, -1] as const).find((oneSide) => this.trainAt(oneSide)?.id === train.id);
    if (!side || !this.isBoarding(train)) {
      Object.assign(ride, { isGettingOff: false, stopsLeft: 0, ...this.placeInCar(train, ride.car, ride.at.x) });
      if (ride.seat) ride.way = [spotOfSeat(ride.seat)];
      return false;
    }
    const { shiftMetres } = this.trainAt(side)!;
    const metresTo = (along: number) => metresBetween(this.onPlatform(along + shiftMetres, this.fromEdge(side, 0)), passenger.position);
    const door = trainDoors.alongMetres.reduce((nearest, other) => (metresTo(other) < metresTo(nearest) ? other : nearest));
    Object.assign(passenger, this.wayOut(this.at!.layout === 'single' && this.random.next() < 0.5 ? (-side as End) : side, door, shiftMetres), { next: 0, ride: null, isBusy: false });
    return true;
  }

  /** People who were in it before it came. */
  private fill(train: CloseTrain, player: PlayerInStation): void {
    this.filled.add(train.id);
    const { atMost, getOffHereShare, stops } = rules.riders;
    const riding = this.passengers.filter(({ ride }) => ride).length;
    const riderCount = Math.min(atMost - riding, Math.round(this.random.between(0.6, 1) * Math.min(atMost, graphicsNow().drawnAtMostPeople * rules.shareOfDrawnPeople) * this.shareNow));
    const metresTo = (car: number) => Math.hypot(train.cars[car].elements[12] - player.x, train.cars[car].elements[14] - player.z);
    const nearestCars = [...train.cars.keys()].filter((car) => train.cars[car]).sort((one, other) => metresTo(one) - metresTo(other));
    for (let number = 0; number < riderCount; number++) {
      this.toCome.push(() => {
        // Most where the player can see them.
        const car = nearestCars[Math.floor(this.random.next() ** 2 * nearestCars.length)];
        const now = this.trains.find(({ id }) => id === train.id);
        const place = now?.cars[car];
        if (!now || !place) return;
        const spot = this.placeInCar(now, car, this.random.between(-1, 1) * landmarks.trains.closeUp.ride.inside.driverWallMetres);
        const at = spot.seat ? spotOfSeat(spot.seat) : spot.way[0];
        this.add({ steps: [{ at: at.clone().applyMatrix4(place), does: 'walk' }], side: 1, doorAlong: 0 }, 0);
        this.passengers.at(-1)!.ride = { trainId: train.id, car, at, ...spot, way: [], stopsLeft: this.random.next() < getOffHereShare ? 0 : this.random.int(stops.min, stops.max), isGettingOff: false };
      });
    }
  }

  private useTrains(player: PlayerInStation): void {
    const { trains } = this;
    for (const train of trains) {
      train.doorsOpenTowards = [];
      if (!this.filled.has(train.id) && train.cars.length > 0 && this.at!.ways.length > 0) this.fill(train, player);
    }
    for (const side of [1, -1] as const) {
      const train = this.trainAt(side);
      if (!train?.stop) continue;
      const towards = this.onPlatform(0, this.fromEdge(side, 1)).sub(this.onPlatform(0, this.fromEdge(side, 0)));
      trains.find(({ id }) => id === train.id)!.doorsOpenTowards.push({ x: towards.x, z: towards.z });
      if (train.stop.sinceSeconds > rules.boarding.afterDoorsOpenSeconds / 2 && train.stop.leftSeconds > rules.boarding.notInTheLastSeconds / 2) {
        for (const door of trainDoors.alongMetres) this.moving!.open('train', this.onPlatform(door, this.fromEdge(side, 0)), island.trackToPlatformMetres);
      }
      if (this.emptied.has(train.stop.id) || !this.isBoarding(train) || this.at!.ways.length === 0) continue;
      this.emptied.add(train.stop.id);
      for (const passenger of this.passengers) {
        const { ride } = passenger;
        if (ride?.trainId !== train.id) continue;
        if (ride.stopsLeft <= 0 || train.stop.isLast) this.startGettingOff(passenger, train, towards);
        else ride.stopsLeft--;
      }
    }
  }

  // ---- How they look ----

  private turnTo(person: Figure, headingDegrees: number, secondsPassed: number): void {
    const most = TURN_DEGREES_PER_SECOND * secondsPassed;
    person.headingDegrees += THREE.MathUtils.clamp(headingDifference(person.headingDegrees, headingDegrees), -most, most);
  }

  private animate(person: Figure, movedMetres: number, secondsPassed: number): void {
    const { strideMetres, pace } = crowdRules;
    person.seconds += secondsPassed;
    const wanted = secondsPassed > 0 ? Math.min(pace.mostEffort, movedMetres / secondsPassed / pace.walkMetresPerSecond) : 0;
    person.effortShown += THREE.MathUtils.clamp(wanted - person.effortShown, -secondsPassed / pace.settleSeconds, secondsPassed / pace.settleSeconds);
    person.stridePhase += (movedMetres / (strideMetres * person.heightShare * (0.5 + 0.5 * Math.max(0.2, person.effortShown)))) * Math.PI;
    this.draw(person);
  }

  private draw(person: Figure): void {
    person.figure.animate(person.stridePhase, person.effortShown, { seconds: person.seconds, isInCompany: false });
    person.figure.group.position.copy(person.position);
    person.figure.group.rotation.y = -THREE.MathUtils.degToRad(person.headingDegrees);
  }

  private stand(person: Figure, secondsPassed: number, isSearching: boolean): void {
    person.figure.setPose(isSearching ? 'searching' : null);
    this.animate(person, 0, secondsPassed);
  }
}

/** The third spot of the way up from the street is the top of its escalator (metroStationShape.ts). */
const ESCALATOR_TOP_STEP = 2;
