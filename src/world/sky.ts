// The sky: the game clock, the sun, moon and stars, and the weather (haze, cloud, rain, smog).
// Every number and colour comes from data/config/sky.json.

import * as THREE from 'three';
import { dayLengthMinutes } from '../game/dayLengthPreference';
import { colourHex, scene as sceneSettings, sky } from '../config/worldConfig';
import type { Daylight } from './skyPicture';
import { SeededRandom } from './seededRandom';

const { dayNight, weather: weatherRules, stars: starRules } = sky;
type WeatherKind = (typeof weatherRules.kinds)[number];
type Mood = (typeof dayNight.moods)[number];

/** The parts of a weather kind that blend smoothly from one kind to the next. */
const blendedWeatherFields = ['greySkyShare', 'skyBrightnessShare', 'lightShare', 'fogReachShare', 'discShare', 'starsShare', 'rainShare', 'cloudShare', 'highCloudShare'] as const;
type WeatherLook = Pick<WeatherKind, (typeof blendedWeatherFields)[number]>;

const paletteColours = new Map<string, THREE.Color>();
/** A palette colour, made once: the sky asks for the same few every frame. */
function paletteColour(colourName: string): THREE.Color {
  let colour = paletteColours.get(colourName);
  if (!colour) paletteColours.set(colourName, (colour = new THREE.Color(colourHex(colourName))));
  return colour;
}

/** Where the sun is at an hour of the day: degrees above the horizon (negative at night) and its compass heading. */
function sunPlaceAt(hour: number): { degreesUp: number; headingDegrees: number } {
  const { sunriseHour, sunsetHour, highestSunDegrees } = dayNight;
  const dayHours = sunsetHour - sunriseHour;
  if (hour >= sunriseHour && hour < sunsetHour) {
    // East at sunrise, south at midday, west at sunset.
    const shareOfDay = (hour - sunriseHour) / dayHours;
    return { degreesUp: Math.sin(Math.PI * shareOfDay) * highestSunDegrees, headingDegrees: 90 + 180 * shareOfDay };
  }
  // At night it carries on round under the ground, from west through north back to east.
  const shareOfNight = ((hour - sunsetHour + 24) % 24) / (24 - dayHours);
  return { degreesUp: -Math.sin(Math.PI * shareOfNight) * highestSunDegrees, headingDegrees: 270 + 180 * shareOfNight };
}

/** A direction in the sky as a one-metre arrow. Compass heading 0 = north = -z, 90 = east = +x. */
function skyDirection(degreesUp: number, headingDegrees: number, into: THREE.Vector3): THREE.Vector3 {
  const up = THREE.MathUtils.degToRad(degreesUp);
  const heading = THREE.MathUtils.degToRad(headingDegrees);
  return into.set(Math.cos(up) * Math.sin(heading), Math.sin(up), -Math.cos(up) * Math.cos(heading));
}

/** The two moods the hour falls between, and how far it is from the first to the second. */
function moodsAround(hour: number): { earlier: Mood; later: Mood; shareOfWay: number } {
  const moods = dayNight.moods;
  const laterIndex = moods.findIndex((mood) => mood.hour > hour);
  // Before the first mood or after the last, the day wraps round: last mood → first mood.
  const later = moods[Math.max(laterIndex, 0)];
  const earlier = laterIndex > 0 ? moods[laterIndex - 1] : moods[moods.length - 1];
  const hoursApart = (later.hour - earlier.hour + 24) % 24 || 24;
  return { earlier, later, shareOfWay: ((hour - earlier.hour + 24) % 24) / hoursApart };
}

export interface SkyOptions {
  /** For testing: the clock stands still at this hour. */
  fixedHour: number | null;
  /** For testing: the weather stays this kind. */
  fixedWeatherId: string | null;
}

export class Sky {
  /** Hour of the game day, 0 to 24. */
  hour: number;
  /** Degrees the sun is above the horizon right now; negative at night. */
  sunDegreesUp = 0;
  /** From what the camera looks at to where the light (sun or moon) is placed. */
  readonly lightOffset = new THREE.Vector3();

  private readonly sunDisc: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private readonly moonDisc: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private readonly stars: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private readonly rain: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  /** Each raindrop's place inside the rain box: x, height, z. */
  private readonly rainDrops: Float32Array;

  // Fresh each time the game is opened, so the weather isn't the same every session.
  private readonly random = new SeededRandom(`${sky.seed}:weather:${Date.now()}`);
  private weatherKind: WeatherKind;
  /** What the weather looked like when the current kind began to blend in. */
  private lookBefore: WeatherLook;
  private look: WeatherLook;
  private secondsOfThisWeather = 0;
  private weatherLastsSeconds: number;

  private readonly skyColour = new THREE.Color();
  private readonly highSkyColour = new THREE.Color();
  private readonly discDirection = new THREE.Vector3(0, 1, 0);
  private readonly sunPlaceDirection = new THREE.Vector3(0, 1, 0);
  private readonly direction = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private readonly light: THREE.DirectionalLight,
    private readonly ambient: THREE.HemisphereLight,
    private readonly fog: THREE.Fog,
    private readonly background: THREE.Color,
    private readonly options: SkyOptions,
  ) {
    this.hour = options.fixedHour ?? dayNight.startHour;
    const startId = options.fixedWeatherId ?? weatherRules.startKind;
    this.weatherKind = weatherRules.kinds.find((kind) => kind.id === startId) ?? weatherRules.kinds[0];
    this.look = { ...this.weatherKind };
    this.lookBefore = { ...this.weatherKind };
    this.weatherLastsSeconds = this.random.between(weatherRules.lastsSeconds.min, weatherRules.lastsSeconds.max);

    this.sunDisc = this.buildDisc(sky.sun.discColour, sky.sun.discDegrees);
    this.moonDisc = this.buildDisc(sky.moon.discColour, sky.moon.discDegrees);
    this.stars = this.buildStars();
    this.rainDrops = new Float32Array(weatherRules.rain.drops * 3);
    this.rain = this.buildRain();
    scene.add(this.sunDisc, this.moonDisc, this.stars, this.rain);
  }

  /** A flat disc far away that always faces the camera. Haze doesn't hide it; the weather's discShare does. */
  private buildDisc(colourName: string, widthDegrees: number): THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial> {
    const radiusMetres = sky.domeMetres * Math.tan(THREE.MathUtils.degToRad(widthDegrees / 2));
    const material = new THREE.MeshBasicMaterial({ color: paletteColour(colourName), fog: false, transparent: true, depthWrite: false });
    return new THREE.Mesh(new THREE.CircleGeometry(radiusMetres), material);
  }

  private buildStars(): THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> {
    // Seeded, so the same stars are in the same places every night.
    const random = new SeededRandom(`${sky.seed}:stars`);
    const places: number[] = [];
    const colours: number[] = [];
    const starColour = paletteColour(starRules.colour);
    const lowestHeightShare = Math.sin(THREE.MathUtils.degToRad(starRules.lowestDegrees));
    for (let star = 0; star < starRules.count; star++) {
      // Picking the height evenly (not the angle) spreads stars evenly over the dome instead of bunching them overhead.
      const heightShare = random.between(lowestHeightShare, 1);
      const degreesUp = THREE.MathUtils.radToDeg(Math.asin(heightShare));
      const place = skyDirection(degreesUp, random.between(0, 360), this.direction).multiplyScalar(sky.domeMetres);
      places.push(place.x, place.y, place.z);
      const brightness = random.between(starRules.dimmestShare, 1);
      colours.push(starColour.r * brightness, starColour.g * brightness, starColour.b * brightness);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    const material = new THREE.PointsMaterial({ size: starRules.sizePixels, sizeAttenuation: false, vertexColors: true, fog: false, transparent: true, depthWrite: false });
    const stars = new THREE.Points(geometry, material);
    // They move with the camera, so the usual "is it on screen?" test (made once, at the start) would be wrong.
    stars.frustumCulled = false;
    return stars;
  }

  private buildRain(): THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> {
    const { drops, boxWidthMetres, boxHeightMetres, colour, opacity } = weatherRules.rain;
    for (let drop = 0; drop < drops; drop++) {
      this.rainDrops[drop * 3] = (Math.random() - 0.5) * boxWidthMetres;
      this.rainDrops[drop * 3 + 1] = Math.random() * boxHeightMetres;
      this.rainDrops[drop * 3 + 2] = (Math.random() - 0.5) * boxWidthMetres;
    }
    const geometry = new THREE.BufferGeometry();
    // Two ends per drop.
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(drops * 6), 3));
    const rain = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: paletteColour(colour), transparent: true, opacity, depthWrite: false }));
    rain.frustumCulled = false;
    return rain;
  }

  /** What the camera's haze, clouds and mirrors go by (cameraPicture.ts). */
  get daylight(): Daylight {
    return {
      skyColour: this.background,
      hazeColour: this.fog.color,
      sun: this.light,
      highSkyColour: this.highSkyColour,
      sunDirection: this.lightOffset,
      discDirection: this.discDirection,
      sunPlaceDirection: this.sunPlaceDirection,
      viewReachShare: this.look.fogReachShare,
      cloudShare: this.look.cloudShare,
      highCloudShare: this.look.highCloudShare,
      rainShare: this.look.rainShare,
      sunDegreesUp: this.sunDegreesUp,
    };
  }

  /** What to show next to the clock. */
  get weatherName(): string {
    return this.weatherKind.name;
  }

  /** The time as on a 24-hour clock, e.g. "18:05". */
  get clockText(): string {
    const hours = Math.floor(this.hour);
    const minutes = Math.floor((this.hour - hours) * 60);
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }

  update(secondsPassed: number, camera: THREE.Camera): void {
    if (this.options.fixedHour === null) this.hour = (this.hour + (secondsPassed * 24) / (dayLengthMinutes() * 60)) % 24;
    this.updateWeather(secondsPassed);

    const sunPlace = sunPlaceAt(this.hour);
    this.sunDegreesUp = sunPlace.degreesUp;
    const isDay = sunPlace.degreesUp > 0;
    // The moon is kept exactly opposite the sun.
    const moonPlace = { degreesUp: -sunPlace.degreesUp, headingDegrees: sunPlace.headingDegrees + 180 };
    const { earlier, later, shareOfWay } = moodsAround(this.hour);

    // Sky and haze: the hour's colours, then washed out and darkened by the weather.
    this.background.copy(this.afterWeather(paletteColour(earlier.skyColour), paletteColour(later.skyColour), shareOfWay));
    this.highSkyColour.copy(this.afterWeather(paletteColour(earlier.highSkyColour), paletteColour(later.highSkyColour), shareOfWay));
    this.fog.color.copy(this.afterWeather(paletteColour(earlier.fogColour), paletteColour(later.fogColour), shareOfWay));
    this.fog.near = sceneSettings.fog.startMetres * this.look.fogReachShare;
    this.fog.far = sceneSettings.fog.endMetres * this.look.fogReachShare;

    this.ambient.color.copy(paletteColour(earlier.ambientSkyColour)).lerp(paletteColour(later.ambientSkyColour), shareOfWay);
    this.ambient.intensity = THREE.MathUtils.lerp(earlier.ambientIntensity, later.ambientIntensity, shareOfWay) * this.look.skyBrightnessShare;

    // One light: the sun by day, the moon by night. It fades out near the horizon, which hides the swap.
    const lightPlace = isDay ? sunPlace : moonPlace;
    const { distanceMetres, lowestDegrees, fadeWithinDegreesOfHorizon } = dayNight.light;
    const shareAboveHorizon = THREE.MathUtils.clamp(lightPlace.degreesUp / fadeWithinDegreesOfHorizon, 0, 1);
    this.light.intensity = (isDay ? sceneSettings.sun.intensity : sky.moon.lightIntensity) * shareAboveHorizon * this.look.lightShare;
    if (isDay) this.light.color.copy(paletteColour(earlier.sunlightColour)).lerp(paletteColour(later.sunlightColour), shareOfWay);
    else this.light.color.copy(paletteColour(sky.moon.lightColour));
    skyDirection(Math.max(lightPlace.degreesUp, lowestDegrees), lightPlace.headingDegrees, this.lightOffset).multiplyScalar(distanceMetres);

    skyDirection(lightPlace.degreesUp, lightPlace.headingDegrees, this.discDirection);
    skyDirection(sunPlace.degreesUp, sunPlace.headingDegrees, this.sunPlaceDirection);
    this.placeDisc(this.sunDisc, sunPlace, sky.sun.discDegrees, camera);
    this.placeDisc(this.moonDisc, moonPlace, sky.moon.discDegrees, camera);

    const sunDegreesBelowHorizon = -sunPlace.degreesUp;
    const shareOfStarsOut = THREE.MathUtils.clamp(
      (sunDegreesBelowHorizon - starRules.firstSeenSunDegreesBelowHorizon) / (starRules.allOutSunDegreesBelowHorizon - starRules.firstSeenSunDegreesBelowHorizon),
      0,
      1,
    );
    this.stars.material.opacity = shareOfStarsOut * this.look.starsShare;
    this.stars.visible = this.stars.material.opacity > 0;
    this.stars.position.copy(camera.position);

    this.updateRain(secondsPassed, camera);
  }

  /** Blends two sky colours for the hour, then lets the weather wash the colour out to grey and darken it. */
  private afterWeather(earlier: THREE.Color, later: THREE.Color, shareOfWay: number): THREE.Color {
    const colour = this.skyColour.copy(earlier).lerp(later, shareOfWay);
    // How bright the colour looks to the eye, which sees green as brightest and blue as dimmest.
    const greyLevel = 0.2126 * colour.r + 0.7152 * colour.g + 0.0722 * colour.b;
    colour.r = THREE.MathUtils.lerp(colour.r, greyLevel, this.look.greySkyShare);
    colour.g = THREE.MathUtils.lerp(colour.g, greyLevel, this.look.greySkyShare);
    colour.b = THREE.MathUtils.lerp(colour.b, greyLevel, this.look.greySkyShare);
    return colour.multiplyScalar(this.look.skyBrightnessShare);
  }

  private placeDisc(disc: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>, place: { degreesUp: number; headingDegrees: number }, widthDegrees: number, camera: THREE.Camera): void {
    disc.material.opacity = this.look.discShare;
    // Gone once it is fully under the horizon, or fully behind cloud.
    disc.visible = place.degreesUp > -widthDegrees / 2 && disc.material.opacity > 0;
    if (!disc.visible) return;
    disc.position.copy(camera.position).addScaledVector(skyDirection(place.degreesUp, place.headingDegrees, this.direction), sky.domeMetres);
    disc.lookAt(camera.position);
  }

  /** Blends towards the current weather kind and, when its time is up, picks the next one. */
  private updateWeather(secondsPassed: number): void {
    this.secondsOfThisWeather += secondsPassed;
    if (this.options.fixedWeatherId === null && this.secondsOfThisWeather >= this.weatherLastsSeconds) {
      const others = weatherRules.kinds.filter((kind) => kind !== this.weatherKind);
      if (others.length > 0) {
        this.weatherKind = this.random.pickWeighted(
          others,
          others.map((kind) => kind.commonness),
        );
        this.lookBefore = { ...this.look };
        this.secondsOfThisWeather = 0;
        this.weatherLastsSeconds = this.random.between(weatherRules.lastsSeconds.min, weatherRules.lastsSeconds.max);
      }
    }
    const shareChanged = Math.min(1, this.secondsOfThisWeather / weatherRules.changeOverSeconds);
    for (const field of blendedWeatherFields) this.look[field] = THREE.MathUtils.lerp(this.lookBefore[field], this.weatherKind[field], shareChanged);
  }

  /** Moves every raindrop down (and sideways with the wind); one that reaches the bottom of the box starts again at the top. */
  private updateRain(secondsPassed: number, camera: THREE.Camera): void {
    const { drops, boxWidthMetres, boxHeightMetres, fallMetresPerSecond, streakMetres, driftEastMetresPerSecond } = weatherRules.rain;
    const dropsFalling = Math.round(drops * this.look.rainShare);
    this.rain.visible = dropsFalling > 0;
    if (!this.rain.visible) return;

    const halfWidth = boxWidthMetres / 2;
    // A streak leans the way the wind carries the drop.
    const leanMetres = (driftEastMetresPerSecond / fallMetresPerSecond) * streakMetres;
    const ends = this.rain.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let drop = 0; drop < dropsFalling; drop++) {
      let east = this.rainDrops[drop * 3] + driftEastMetresPerSecond * secondsPassed;
      let height = this.rainDrops[drop * 3 + 1] - fallMetresPerSecond * secondsPassed;
      if (height < 0) height += boxHeightMetres;
      if (east > halfWidth) east -= boxWidthMetres;
      if (east < -halfWidth) east += boxWidthMetres;
      this.rainDrops[drop * 3] = east;
      this.rainDrops[drop * 3 + 1] = height;
      const south = this.rainDrops[drop * 3 + 2];
      ends.setXYZ(drop * 2, east, height, south);
      ends.setXYZ(drop * 2 + 1, east - leanMetres, height + streakMetres, south);
    }
    ends.needsUpdate = true;
    this.rain.geometry.setDrawRange(0, dropsFalling * 2);
    // The box is centred on the camera, so there is always rain in front of it wherever it goes.
    this.rain.position.set(camera.position.x, camera.position.y - boxHeightMetres / 2, camera.position.z);
  }
}
