// How the sky looks in every direction: deep above and pale at the horizon, warm round a low sun, with two layers of
// clouds drifting over: heaped white ones, bright towards the sun and grey underneath, and thin streaks and ripples far
// above them. The sky the camera sees, what puddles mirror and the plain sky of the Low graphics level all come from here.
// Colours by the hour and how cloudy each weather is: data/config/sky.json. The rest: camera-look.json → sky.

import * as THREE from 'three';
import { cameraLook, colourHex } from '../config/worldConfig';
import { waitForAtStartup } from '../game/startupWork';

const { sky } = cameraLook;

/** What the sky is like right now, for the haze, the clouds and what puddles mirror. */
export interface Daylight {
  /** Half way up, right above, and at the horizon. */
  skyColour: THREE.Color;
  highSkyColour: THREE.Color;
  hazeColour: THREE.Color;
  sun: THREE.DirectionalLight;
  /** Where the light comes from. It never comes from as low as the setting sun stands (sky.json → light). */
  sunDirection: THREE.Vector3;
  /** Where the sun or the moon is really seen. */
  discDirection: THREE.Vector3;
  /** Where the sun is, even when it is under the horizon: the glow after sunset stays on its side. */
  sunPlaceDirection: THREE.Vector3;
  /** 1 in clear weather, less the shorter the view is. */
  viewReachShare: number;
  rainShare: number;
  /** How much of the sky the heaped clouds cover, and how thick the high thin ones are. */
  cloudShare: number;
  highCloudShare: number;
  sunDegreesUp: number;
}

/** Empty, a sky without clouds, until the worker has it ready. */
function cloudPicture(): THREE.DataTexture {
  const { picturePixels } = sky.clouds;
  const picture = new THREE.DataTexture(new Uint8Array(picturePixels * picturePixels * 4), picturePixels, picturePixels);
  picture.wrapS = picture.wrapT = THREE.RepeatWrapping;
  picture.minFilter = THREE.LinearMipmapLinearFilter;
  picture.magFilter = THREE.LinearFilter;
  picture.generateMipmaps = true;
  picture.anisotropy = 4;
  picture.needsUpdate = true;
  const painter = new Worker(new URL('./cloudShapesWorker.ts', import.meta.url), { type: 'module' });
  waitForAtStartup(
    new Promise<void>((resolve) => {
      painter.onmessage = ({ data }: MessageEvent<Uint8Array<ArrayBuffer>>) => {
        picture.image.data = data;
        picture.needsUpdate = true;
        painter.terminate();
        resolve();
      };
      painter.onerror = (problem) => {
        console.error('The clouds could not be drawn; the sky stays clear', problem.message);
        resolve();
      };
    }),
  );
  painter.postMessage(picturePixels);
  return picture;
}

const colour = (name?: string) => ({ value: new THREE.Color(name ? colourHex(name) : undefined) });
const number = () => ({ value: 0 });
/** The numbers the shader below asks for; whoever uses it hands these over. */
export const skyNumbers = {
  cloudPicture: { value: cloudPicture() },
  skyColour: colour(),
  highSkyColour: colour(),
  hazeColour: colour(),
  sunColour: colour(),
  discDirection: { value: new THREE.Vector3(0, 1, 0) },
  sunPlaceDirection: { value: new THREE.Vector3(0, 1, 0) },
  /** 1 while the sun is near the horizon, 0 high in the day and at night. */
  eveningGlow: number(),
  eveningColour: colour(sky.evening.nearSunColour),
  eveningFarColour: colour(sky.evening.awayFromSunColour),
  cloudShare: number(),
  highCloudShare: number(),
  /** Seconds since the start: the wind. */
  skySeconds: number(),
};

export function updateSkyNumbers(daylight: Daylight, secondsPassed: number): void {
  skyNumbers.skyColour.value.copy(daylight.skyColour);
  skyNumbers.highSkyColour.value.copy(daylight.highSkyColour);
  skyNumbers.hazeColour.value.copy(daylight.hazeColour);
  skyNumbers.sunColour.value.copy(daylight.sun.color).multiplyScalar(daylight.sun.intensity);
  skyNumbers.discDirection.value.copy(daylight.discDirection).normalize();
  skyNumbers.sunPlaceDirection.value.copy(daylight.sunPlaceDirection).normalize();
  const { goneAtSunDegrees, strongestBelowSunDegrees, nightAtSunDegrees } = sky.evening;
  const { sunDegreesUp } = daylight;
  // Weather that hides the sun hides its glow as well.
  const sunShare = 1 - THREE.MathUtils.smoothstep(daylight.cloudShare, sky.evening.hiddenByCloudShare.min, sky.evening.hiddenByCloudShare.max);
  skyNumbers.eveningGlow.value = sunShare * (1 - THREE.MathUtils.smoothstep(sunDegreesUp, strongestBelowSunDegrees, goneAtSunDegrees)) * THREE.MathUtils.smoothstep(sunDegreesUp, nightAtSunDegrees, 0);
  skyNumbers.cloudShare.value = daylight.cloudShare;
  skyNumbers.highCloudShare.value = daylight.highCloudShare;
  skyNumbers.skySeconds.value += secondsPassed;
}

const { clouds, highClouds, evening } = sky;
const float = (value: number) => value.toFixed(5);
/** GLSL: skyTowards(direction) gives the colour, and in its fourth number how much cloud is in the way of the stars. */
export const skyShader = /* glsl */ `
  uniform sampler2D cloudPicture;
  uniform vec3 skyColour;
  uniform vec3 highSkyColour;
  uniform vec3 hazeColour;
  uniform vec3 sunColour;
  uniform vec3 discDirection;
  uniform vec3 sunPlaceDirection;
  uniform float eveningGlow;
  uniform vec3 eveningColour;
  uniform vec3 eveningFarColour;
  uniform float cloudShare;
  uniform float highCloudShare;
  uniform float skySeconds;

  /** How thick the heaped clouds are over a spot: 0 = blue sky. The same picture at three sizes, so its repeat does not show. */
  float cloudAt(vec2 spot) {
    float shape = texture(cloudPicture, spot).r * 0.62 + texture(cloudPicture, spot * 2.63 + vec2(0.37, 0.11)).r * 0.22 + texture(cloudPicture, spot * 6.3 + vec2(0.71, 0.53)).r * 0.10 + texture(cloudPicture, spot * 5.1).g * 0.06;
    float patches = texture(cloudPicture, spot * 0.31 + vec2(0.13, 0.67)).r;
    float edge = 1.0 - cloudShare * 0.78 - (patches - 0.5) * 0.35 * (1.0 - cloudShare);
    return smoothstep(edge, edge + ${float(clouds.softness)}, shape);
  }

  /** The same without its fine edges, for the shade inside a cloud. */
  float roughCloudAt(vec2 spot) {
    float shape = texture(cloudPicture, spot).r * 0.74 + texture(cloudPicture, spot * 2.63 + vec2(0.37, 0.11)).r * 0.26;
    float edge = 1.0 - cloudShare * 0.78;
    return smoothstep(edge, edge + ${float(clouds.softness)}, shape);
  }

  vec4 skyTowards(vec3 direction) {
    float up = max(direction.y, 0.0);
    vec3 colour = mix(skyColour, highSkyColour, 1.0 - exp(-up * ${float(sky.highSkySpread)}));
    colour = mix(colour, hazeColour, exp(-up * ${float(sky.horizonSpread)}));

    // Evening and morning: orange round the sun, a pink band over the haze on the other side.
    float sunNear = max(dot(direction, discDirection), 0.0);
    float sunSide = dot(normalize(direction.xz + 0.0001), normalize(sunPlaceDirection.xz + 0.0001)) * 0.5 + 0.5;
    float fromBand = (up - 0.16) * 7.0;
    float lowBand = exp(-up * ${float(evening.spread)});
    colour = mix(colour, eveningColour, eveningGlow * sunSide * sunSide * lowBand * ${float(evening.nearSunStrength)});
    colour = mix(colour, eveningFarColour, eveningGlow * (1.0 - sunSide) * exp(-fromBand * fromBand) * ${float(evening.awayFromSunStrength)});
    colour += sunColour * ${float(sky.sunGlow)} * (pow(sunNear, 220.0) * 0.6 + pow(sunNear, 14.0) * 0.10);

    float grey = dot(colour, vec3(0.2126, 0.7152, 0.0722));
    vec3 lightOnClouds = sunColour * 0.30 + eveningColour * eveningGlow * (0.25 + 0.55 * sunSide);
    float cover = 0.0;

    // The high thin ones: streaks along the wind, and in places ripples.
    vec2 far = direction.xz / (up + 0.16) / ${float(highClouds.kilometres)} * 8.0 + vec2(skySeconds * ${float(highClouds.driftKilometresPerSecond / highClouds.kilometres)}, 0.0);
    vec2 turned = vec2(far.x * 0.83 + far.y * 0.56, -far.x * 0.56 + far.y * 0.83);
    float streaks = texture(cloudPicture, turned * vec2(0.7, 1.3)).b * 0.45 + texture(cloudPicture, turned * vec2(1.9, 3.3) + 0.3).b * 0.3 + texture(cloudPicture, turned * vec2(3.1, 4.7) + 0.6).r * 0.25;
    float ripples = texture(cloudPicture, far * 1.9).a;
    float wherever = texture(cloudPicture, far * 0.23 + 0.41).r;
    float thin = smoothstep(0.38, 1.0, mix(streaks, ripples * 0.55 + texture(cloudPicture, far * 1.1 + 0.2).r * 0.45, smoothstep(0.5, 0.75, wherever))) * smoothstep(0.75 - highCloudShare, 1.15 - highCloudShare * 0.7, wherever + 0.25);
    thin *= smoothstep(0.03, 0.22, up) * ${float(highClouds.strength)} * smoothstep(0.0, 0.2, highCloudShare);
    colour = mix(colour, max(colour, vec3(grey) * 0.55 + lightOnClouds * 1.05), thin);
    cover = thin;

    // The heaped ones, on a flat floor a kilometre up: small and crowded towards the horizon.
    vec2 spot = direction.xz / (up + 0.07) / ${float(clouds.kilometres)} + skySeconds * vec2(${float(clouds.driftKilometresPerSecond / clouds.kilometres)}, ${float(clouds.driftKilometresPerSecond / clouds.kilometres / 3)});
    float thick = cloudAt(spot);
    // What lies between this bit and the sun keeps the light off it. Read before the "if": inside one a graphics card may pick the wrong size of picture.
    vec2 towardsSun = discDirection.xz / (max(discDirection.y, 0.0) + 0.35) * ${float(clouds.lightStepKilometres / clouds.kilometres)};
    float before = roughCloudAt(spot + towardsSun) * 0.6 + roughCloudAt(spot + towardsSun * 2.2) * 0.4;
    // Under a closed cover the light comes through unevenly.
    float uneven = 0.72 + 0.62 * texture(cloudPicture, spot * 0.8 + vec2(0.19, 0.83)).r;
    if (thick > 0.0) {
      float lit = exp(-(before * 0.9 + thick * 0.55) * ${float(clouds.shadeStrength)});
      vec3 shaded = mix(vec3(grey), colour, 0.45) * mix(1.0, uneven, cloudShare) * ${float(clouds.undersideBrightness)};
      vec3 cloudColour = mix(shaded, shaded * 0.55 + lightOnClouds * ${float(clouds.litBrightness)}, lit);
      // Thin edges in front of the sun shine.
      cloudColour += sunColour * pow(sunNear, 10.0) * (1.0 - thick) * 0.35;
      // Far ones fade into the haze.
      cloudColour = mix(cloudColour, colour, exp(-up * ${float(clouds.hazeOverThem)}));
      float solid = thick * smoothstep(0.012, 0.10, up);
      colour = mix(colour, cloudColour, solid);
      cover = max(cover, solid);
    }
    return vec4(colour, cover);
  }
`;

/** The sky for the Low graphics level, where no camera effects run that would draw it: behind everything, only where nothing else is. */
export function buildSkyDome(isDepthReversed: boolean): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: skyNumbers,
    vertexShader: /* glsl */ `
      varying vec3 vWay;
      void main() {
        vWay = position;
        vec4 place = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        // As far away as can be.
        gl_Position = ${isDepthReversed ? 'vec4(place.xy, 0.0, place.w)' : 'place.xyww'};
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vWay;
      #define texture texture2D
      ${skyShader}
      #undef texture
      void main() {
        gl_FragColor = vec4(skyTowards(normalize(vWay)).rgb, 1.0);
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), material);
  dome.frustumCulled = false;
  // After everything solid, so it is only worked out where the sky is really seen.
  dome.renderOrder = 1000;
  return dome;
}
