// What the camera makes of the drawn world. The scene is drawn into a picture first, with how far away every dot
// is; from those two this file works out, dot by dot: soft shade in corners (ambient occlusion), haze with
// sunbeams (volumetric fog), puddles that mirror the street, blur on fast vehicles, and film colours (ACES).
// Every number comes from data/config/camera-look.json; which effects run comes from the Graphics level (scene.json).

import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { cameraLook } from '../config/worldConfig';
import { skyNumbers, skyShader, updateSkyNumbers, type Daylight } from './skyPicture';
import { CLOUD_LAYER, surfacePictureStack, surfacesAreRich, wetnessNow } from './surfaces';

const { cornerShade, haze, mirrors, motionBlur, film } = cameraLook;

export interface CameraEffects {
  cornerShade: boolean;
  hazeSteps: number;
  mirrors: boolean;
  motionBlur: boolean;
}

/** Turns places on the screen and distances into places in the world, and back. The distance picture is reversed or logarithmic (see main.ts, where the renderer is made). */
const placeShader = /* glsl */ `
  uniform sampler2D distancePicture;
  uniform mat4 cameraPlace;
  uniform mat4 cameraLens;
  uniform float logFar;
  uniform highp sampler2DArray surfacePictures;
  uniform vec3 sunDirection;
  uniform float seconds;
  #ifdef DEPTH_REVERSED
    float metresFromDepth(float depth) { return cameraLens[3][2] / max(depth + cameraLens[2][2], 0.0000001); }
    bool isSkyDepth(float depth) { return depth <= 0.0000001; }
  #else
    float metresFromDepth(float depth) { return exp2(depth * logFar) - 1.0; }
    bool isSkyDepth(float depth) { return depth >= 0.99999; }
  #endif
  float metresAt(vec2 spot) {
    float depth = texture(distancePicture, spot).r;
    return isSkyDepth(depth) ? 5000.0 : metresFromDepth(depth);
  }
  vec3 beforeCamera(vec2 spot, float metres) {
    vec2 across = spot * 2.0 - 1.0;
    return vec3((across.x + cameraLens[2][0]) / cameraLens[0][0], (across.y + cameraLens[2][1]) / cameraLens[1][1], -1.0) * metres;
  }
  // The same uneven dots everywhere on the screen: hides that only a few steps are taken.
  float dither(vec2 dot) { return fract(52.9829189 * fract(dot.x * 0.06711056 + dot.y * 0.00583715)); }
`;

const wholeScreen = /* glsl */ `
  out vec2 vSpot;
  void main() { vSpot = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** Half as fine as the screen: how shaded each dot is, and how much haze lies before it. */
const airShader = /* glsl */ `
  precision highp sampler2DShadow;
  in vec2 vSpot;
  layout(location = 0) out vec4 shadeAndMetres;
  layout(location = 1) out vec4 hazeBefore;
  ${placeShader}
  ${skyShader}
  // The dots here lie right on the border between dots of the distance picture. Left to rounding, some rows would read
  // the wrong neighbour, take flat ground for a slope and shade it: grey stripes from edge to edge. So always the middle of a real dot.
  vec2 onADistanceDot(vec2 spot) {
    vec2 dots = vec2(textureSize(distancePicture, 0));
    return (floor(spot * dots - 0.25) + 0.5) / dots;
  }
  vec3 seenAt(vec2 spot) {
    vec2 onDot = onADistanceDot(spot);
    return beforeCamera(onDot, metresAt(onDot));
  }
  uniform vec2 dotSize;
  uniform float screenHeight;
  uniform sampler2DShadow sunShadows;
  uniform mat4 sunPlace;
  uniform float hazeThickness;

  #ifdef CORNER_SAMPLES
  float cornerShade(vec3 here, vec3 facing, float metres) {
    float reachOnScreen = ${cornerShade.reachMetres.toFixed(2)} * cameraLens[1][1] * 0.5 / metres;
    if (reachOnScreen < dotSize.y * 1.5) return 1.0;
    reachOnScreen = min(reachOnScreen, 0.22);
    float turn = dither(gl_FragCoord.xy) * 6.2831853;
    float blocked = 0.0;
    for (int index = 0; index < CORNER_SAMPLES; index++) {
      float along = (float(index) + 0.5) / float(CORNER_SAMPLES);
      float angle = turn + float(index) * 2.3999632;
      vec2 there = vSpot + vec2(cos(angle) * dotSize.x / dotSize.y, sin(angle)) * reachOnScreen * along;
      vec3 other = seenAt(there) - here;
      float squared = dot(other, other);
      float near = max(0.0, 1.0 - squared / ${(cornerShade.reachMetres * cornerShade.reachMetres).toFixed(3)});
      blocked += near * max(0.0, dot(other, facing) - 0.012 * metres * 0.2 - 0.01) / (squared + 0.02) * sqrt(squared + 0.0001);
    }
    float open = clamp(1.0 - blocked * 2.0 * ${cornerShade.strength.toFixed(2)} / float(CORNER_SAMPLES), 0.0, 1.0);
    return mix(open, 1.0, smoothstep(${cornerShade.fadesOutMetres.min.toFixed(1)}, ${cornerShade.fadesOutMetres.max.toFixed(1)}, metres));
  }
  #endif

  void main() {
    vec2 onDot = onADistanceDot(vSpot);
    float depth = texture(distancePicture, onDot).r;
    bool isSky = isSkyDepth(depth);
    float metres = isSky ? 5000.0 : metresFromDepth(depth);
    vec3 here = beforeCamera(onDot, metres);
    shadeAndMetres = vec4(1.0, metres, 0.0, 1.0);
    #ifdef CORNER_SAMPLES
      if (!isSky) {
        // Which way the surface faces, from its neighbours; the nearer of each pair, so an edge does not count as a slope.
        vec3 right = seenAt(vSpot + vec2(dotSize.x, 0.0)) - here;
        vec3 left = here - seenAt(vSpot - vec2(dotSize.x, 0.0));
        vec3 above = seenAt(vSpot + vec2(0.0, dotSize.y)) - here;
        vec3 below = here - seenAt(vSpot - vec2(0.0, dotSize.y));
        vec3 facing = normalize(cross(abs(right.z) < abs(left.z) ? right : left, abs(above.z) < abs(below.z) ? above : below));
        shadeAndMetres.x = cornerShade(here, facing, metres);
      }
    #endif

    vec3 eye = cameraPlace[3].xyz;
    vec3 way = mat3(cameraPlace) * here;
    float wayMetres = length(way);
    way /= wayMetres;
    float reach = min(wayMetres, ${haze.reachMetres.toFixed(1)});
    vec3 light = vec3(0.0);
    float through = 1.0;
    #ifdef HAZE_STEPS
      float towardsSun = dot(way, sunDirection);
      float g = ${haze.forwardScatter.toFixed(2)};
      float gather = (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * towardsSun, 1.5)) + 0.04;
      float start = dither(gl_FragCoord.xy);
      float before = 0.0;
      for (int index = 0; index < HAZE_STEPS; index++) {
        // Short steps near the camera, long ones far off.
        float share = (float(index) + start) / float(HAZE_STEPS);
        float at = reach * share * share;
        float stepMetres = max(at - before, 0.0);
        before = at;
        vec3 spot = eye + way * at;
        float thick = hazeThickness * exp(-max(spot.y, 0.0) / ${haze.heightMetres.toFixed(1)});
        #ifdef HAS_PICTURES
          float patch_ = texture(surfacePictures, vec3((spot.xz + vec2(seconds * ${haze.driftMetresPerSecond.toFixed(2)}, spot.y * 1.7)) / ${haze.patchMetres.toFixed(1)}, ${CLOUD_LAYER.toFixed(1)})).b;
          thick *= 1.0 + ${haze.patchiness.toFixed(2)} * (patch_ - 0.5) * 2.0;
        #endif
        float lit = 1.0;
        #ifdef SUN_SHADOWS
          vec4 onShadow = sunPlace * vec4(spot, 1.0);
          if (all(greaterThan(onShadow.xyz, vec3(0.0))) && all(lessThan(onShadow.xyz, vec3(1.0)))) lit = texture(sunShadows, onShadow.xyz);
        #endif
        float lost = 1.0 - exp(-thick * stepMetres);
        light += through * lost * (hazeColour * ${haze.skyShare.toFixed(2)} + sunColour * gather * lit * ${haze.sunShare.toFixed(2)});
        through *= 1.0 - lost;
      }
    #endif
    hazeBefore = vec4(light, through);
  }
`;

/** Takes the grain out of the picture above: the middle of the dots around, but only of those equally far away. */
const smoothAirShader = /* glsl */ `
  in vec2 vSpot;
  layout(location = 0) out vec4 shadeAndMetres;
  layout(location = 1) out vec4 hazeBefore;
  uniform sampler2D shadePicture;
  uniform sampler2D hazePicture;
  uniform vec2 dotSize;
  void main() {
    vec4 here = texture(shadePicture, vSpot);
    float shade = 0.0;
    vec4 air = vec4(0.0);
    float weights = 0.0;
    for (int down = -2; down < 2; down++) {
      for (int right = -2; right < 2; right++) {
        vec2 there = vSpot + (vec2(float(right), float(down)) + 0.5) * dotSize;
        vec4 other = texture(shadePicture, there);
        float weight = max(0.001, 1.0 - abs(other.y - here.y) / (0.04 * here.y + 0.05));
        shade += other.x * weight;
        air += texture(hazePicture, there) * weight;
        weights += weight;
      }
    }
    shadeAndMetres = vec4(shade / weights, here.y, 0.0, 1.0);
    hazeBefore = air / weights;
  }
`;

/** Puts it together: the drawn scene, mirrors in the puddles, shade, haze, sky. */
const worldShader = /* glsl */ `
  in vec2 vSpot;
  layout(location = 0) out vec4 seen;
  uniform sampler2D drawnPicture;
  uniform sampler2D shadePicture;
  uniform sampler2D hazePicture;
  uniform mat4 worldToScreen;
  uniform float rain;
  ${placeShader}
  ${skyShader}

  float ripple(vec2 spot) {
    // Rings from raindrops: one drop per cell, again and again.
    vec2 cell = floor(spot * 3.0);
    vec2 inCell = fract(spot * 3.0) - 0.5;
    float luck = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
    float age = fract(seconds * (0.9 + luck * 0.5) + luck);
    float ring = length(inCell - (vec2(luck, fract(luck * 7.3)) - 0.5) * 0.4) - age * 0.5;
    return sin(ring * 45.0) * exp(-abs(ring) * 26.0) * (1.0 - age);
  }

  vec3 mirrored(vec3 spot, vec3 way, float metres) {
    vec2 lean = vec2(0.0);
    #ifdef HAS_PICTURES
      lean = (texture(surfacePictures, vec3(spot.xz * 0.5 + seconds * 0.02, ${CLOUD_LAYER.toFixed(1)})).rg - 0.5) * ${mirrors.rippleStrength.toFixed(3)};
    #endif
    if (rain > 0.0 && metres < 30.0) lean += vec2(ripple(spot.xz), ripple(spot.zx + 5.3)) * ${mirrors.rippleStrength.toFixed(3)} * 2.5 * rain;
    vec3 bounce = reflect(way, normalize(vec3(lean.x, 1.0, lean.y)));
    bounce.y = abs(bounce.y);
    vec3 colour = skyTowards(bounce).rgb;
    #ifdef MIRROR_STEPS
      float before = 0.0;
      float start = 0.6 + 0.4 * dither(gl_FragCoord.xy);
      for (int index = 0; index < MIRROR_STEPS; index++) {
        float share = (float(index) + start) / float(MIRROR_STEPS);
        float at = ${mirrors.reachMetres.toFixed(1)} * share * share;
        vec4 onScreen = worldToScreen * vec4(spot + bounce * at, 1.0);
        vec2 there = onScreen.xy / onScreen.w * 0.5 + 0.5;
        if (onScreen.w <= 0.0 || any(lessThan(there, vec2(0.0))) || any(greaterThan(there, vec2(1.0)))) break;
        float behind = onScreen.w - metresAt(there);
        // The margin: seen from high up, a rounding error would make flat water find itself.
        if (behind > 0.05 + metres * 0.002 && behind < max(0.6, (at - before) * 2.2)) {
          // Went past it: halve the last step a few times to find where.
          float low = before;
          float high = at;
          for (int halving = 0; halving < 5; halving++) {
            float middle = (low + high) * 0.5;
            onScreen = worldToScreen * vec4(spot + bounce * middle, 1.0);
            there = onScreen.xy / onScreen.w * 0.5 + 0.5;
            if (onScreen.w > metresAt(there)) high = middle;
            else low = middle;
          }
          vec2 fromEdge = min(there, 1.0 - there);
          colour = mix(colour, texture(drawnPicture, there).rgb, smoothstep(0.0, 0.08, min(fromEdge.x, fromEdge.y)));
          break;
        }
        before = at;
      }
    #endif
    return colour;
  }

  void main() {
    vec4 drawn = texture(drawnPicture, vSpot);
    float depth = texture(distancePicture, vSpot).r;
    vec3 eye = cameraPlace[3].xyz;
    bool isSky = isSkyDepth(depth);
    float metres = isSky ? 5000.0 : metresFromDepth(depth);
    vec3 toSpot = mat3(cameraPlace) * beforeCamera(vSpot, metres);
    vec3 way = normalize(toSpot);
    vec3 colour = drawn.rgb;
    if (isSky) {
      // Sun, moon and stars are drawn over the flat sky colour; what they add goes on top of the clouds.
      vec4 behind = skyTowards(way);
      colour = behind.rgb + max(drawn.rgb - skyColour, 0.0) * (1.0 - behind.a);
    } else {
      #ifdef HAS_MIRRORS
        // Wet ground leaves how much it mirrors where transparency would be (surfaces.ts).
        float mirrorShare = 1.0 - drawn.a;
        if (mirrorShare > 0.01) {
          float glancing = pow(1.0 - max(-way.y, 0.0), 3.0);
          colour = mix(colour, mirrored(eye + toSpot, way, metres), clamp(mirrorShare * mix(${mirrors.lowestShare.toFixed(2)}, 1.0, glancing), 0.0, 1.0));
        }
      #endif
      // From the coarser picture, the dots that are as far away as this one.
      vec2 coarse = vec2(textureSize(shadePicture, 0));
      vec2 corner = floor(vSpot * coarse - 0.5) + 0.5;
      float shade = 0.0;
      vec4 air = vec4(0.0);
      float weights = 0.0;
      for (int index = 0; index < 4; index++) {
        vec2 there = (corner + vec2(float(index & 1), float(index >> 1))) / coarse;
        vec4 other = texture(shadePicture, there);
        float weight = 1.0 / (0.02 + abs(other.y - metres) / (metres * 0.05 + 0.05));
        shade += other.x * weight;
        air += texture(hazePicture, there) * weight;
        weights += weight;
      }
      colour *= shade / weights;
      air /= weights;
      colour = colour * air.a + air.rgb;
      seen = vec4(colour, 1.0);
      return;
    }
    vec4 air = texture(hazePicture, vSpot);
    seen = vec4(colour * air.a + air.rgb, 1.0);
  }
`;

/** The last step, onto the screen: fast vehicles smeared along the way they go, then film colours. */
const filmShader = /* glsl */ `
  in vec2 vSpot;
  uniform sampler2D seenPicture;
  uniform float sharpen;
  ${placeShader}
  #ifdef BLUR_SAMPLES
    uniform int fastCount;
    // Of each fast vehicle: the part of the screen it can be on, its middle and half its height, which way it points
    // and half its length and width, and how far it moved over the screen while the shutter was open.
    uniform vec4 fastArea[FAST_AT_MOST];
    uniform vec4 fastMiddle[FAST_AT_MOST];
    uniform vec4 fastSize[FAST_AT_MOST];
    uniform vec2 fastMove[FAST_AT_MOST];
    bool isOnVehicle(int index, vec2 there) {
      vec3 off = cameraPlace[3].xyz + mat3(cameraPlace) * beforeCamera(there, metresAt(there)) - fastMiddle[index].xyz;
      vec2 along = fastSize[index].xy;
      return abs(off.y) < fastMiddle[index].w && abs(dot(off.xz, along)) < fastSize[index].z && abs(dot(off.xz, vec2(-along.y, along.x))) < fastSize[index].w;
    }
  #endif
  void main() {
    vec3 colour = texture(seenPicture, vSpot).rgb;
    if (sharpen > 0.0) {
      // Drawn with fewer dots than the screen has: what differs from its neighbours is brought out again, but never beyond them, or edges would get halos.
      vec2 dot_ = 1.0 / vec2(textureSize(seenPicture, 0));
      vec3 above = texture(seenPicture, vSpot + vec2(0.0, dot_.y)).rgb;
      vec3 below = texture(seenPicture, vSpot - vec2(0.0, dot_.y)).rgb;
      vec3 left = texture(seenPicture, vSpot - vec2(dot_.x, 0.0)).rgb;
      vec3 right = texture(seenPicture, vSpot + vec2(dot_.x, 0.0)).rgb;
      vec3 darkest = min(colour, min(min(above, below), min(left, right)));
      vec3 brightest = max(colour, max(max(above, below), max(left, right)));
      colour = clamp(colour + (colour * 4.0 - above - below - left - right) * sharpen, darkest, brightest);
    }
    #ifdef BLUR_SAMPLES
      for (int index = 0; index < fastCount; index++) {
        vec4 area = fastArea[index];
        if (any(lessThan(vSpot, area.xy)) || any(greaterThan(vSpot, area.zw))) continue;
        bool isVehicle = isOnVehicle(index, vSpot);
        vec3 sharp = colour;
        vec3 sum = vec3(0.0);
        float start = dither(gl_FragCoord.xy);
        for (int step_ = 0; step_ < BLUR_SAMPLES; step_++) {
          vec2 there = vSpot + fastMove[index] * ((float(step_) + start) / float(BLUR_SAMPLES) - 0.5);
          // The street beside it stays sharp: only what is on the vehicle is smeared over it.
          sum += isVehicle || isOnVehicle(index, there) ? texture(seenPicture, there).rgb : sharp;
        }
        colour = sum / float(BLUR_SAMPLES);
      }
    #endif
    gl_FragColor = vec4(colour, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // A trace of grain: without it a clear sky shows stripes.
    gl_FragColor.rgb += (dither(gl_FragCoord.xy + 17.0) - 0.5) / 255.0;
  }
`;

/** A vehicle on the move, as far as its blur goes. */
export interface FastVehicle {
  /** Its middle, on the ground. */
  x: number;
  y: number;
  z: number;
  /** Metres per second, eastwards and southwards. */
  speedX: number;
  speedZ: number;
  lengthMetres: number;
  widthMetres: number;
  heightMetres: number;
}

const number = (value: number) => ({ value });
const picture = () => ({ value: null as THREE.Texture | null });

export class CameraPicture {
  private readonly drawn: THREE.WebGLRenderTarget;
  private readonly air: THREE.WebGLRenderTarget;
  private readonly smoothAir: THREE.WebGLRenderTarget;
  private readonly seen: THREE.WebGLRenderTarget;
  private readonly quad = new FullScreenQuad();
  private readonly worldToScreen = new THREE.Matrix4();
  private readonly size = new THREE.Vector2();

  // Shared by all four steps, so each number is set once a frame.
  private readonly numbers = {
    distancePicture: picture(),
    cameraPlace: { value: new THREE.Matrix4() },
    cameraLens: { value: new THREE.Matrix4() },
    logFar: number(1),
    surfacePictures: surfacePictureStack,
    ...skyNumbers,
    sunDirection: { value: new THREE.Vector3(0, 1, 0) },
    seconds: number(0),
    dotSize: { value: new THREE.Vector2() },
    screenHeight: number(1),
    sunShadows: picture(),
    sunPlace: { value: new THREE.Matrix4() },
    hazeThickness: number(0),
    drawnPicture: picture(),
    shadePicture: picture(),
    hazePicture: picture(),
    seenPicture: picture(),
    sharpen: number(0),
    worldToScreen: { value: this.worldToScreen },
    rain: number(0),
    fastCount: number(0),
    fastArea: { value: Array.from({ length: motionBlur.vehiclesAtMost }, () => new THREE.Vector4()) },
    fastMiddle: { value: Array.from({ length: motionBlur.vehiclesAtMost }, () => new THREE.Vector4()) },
    fastSize: { value: Array.from({ length: motionBlur.vehiclesAtMost }, () => new THREE.Vector4()) },
    fastMove: { value: Array.from({ length: motionBlur.vehiclesAtMost }, () => new THREE.Vector2()) },
  };
  private readonly airStep = this.step(airShader);
  private readonly smoothAirStep = this.step(smoothAirShader);
  private readonly worldStep = this.step(worldShader);
  private readonly filmStep = this.step(filmShader, true);

  /** `edgeSamples`: how often every dot is looked at along edges, to smooth them; 0 = not at all. */
  constructor(private readonly renderer: THREE.WebGLRenderer, edgeSamples: number) {
    // Brighter than white must survive until the film colours.
    const bright = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false } as const;
    // Low needs no transparency in its picture, so half the memory traffic will do.
    const canStoreBright = renderer.extensions.has('EXT_color_buffer_float');
    const compact = surfacesAreRich ? {} : canStoreBright ? ({ format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type, resolveDepthBuffer: false } as const) : ({ type: renderer.extensions.has('EXT_color_buffer_half_float') ? THREE.HalfFloatType : THREE.UnsignedByteType, resolveDepthBuffer: false } as const);
    this.drawn = new THREE.WebGLRenderTarget(1, 1, { ...bright, ...compact, depthBuffer: true, samples: edgeSamples, depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType) });
    this.air = new THREE.WebGLRenderTarget(1, 1, { ...bright, count: 2 });
    this.smoothAir = new THREE.WebGLRenderTarget(1, 1, { ...bright, count: 2 });
    this.seen = new THREE.WebGLRenderTarget(1, 1, bright);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
  }

  private step(fragmentShader: string, isLast = false): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: this.numbers,
      vertexShader: isLast ? wholeScreen.replace('out vec2', 'varying vec2') : wholeScreen,
      fragmentShader: isLast ? fragmentShader.replace('in vec2 vSpot', 'varying vec2 vSpot') : fragmentShader,
      glslVersion: isLast ? null : THREE.GLSL3,
      depthTest: false,
      depthWrite: false,
      toneMapped: isLast,
    });
  }

  /** Turns parts of the shaders on and off; the graphics card only works out what the level asks for. */
  private chooseEffects(effects: CameraEffects, hasSunShadows: boolean): void {
    const pictures = { ...(surfacesAreRich && { HAS_PICTURES: '' }), ...(this.renderer.capabilities.reversedDepthBuffer && { DEPTH_REVERSED: '' }) };
    const wanted: Array<[THREE.ShaderMaterial, Record<string, unknown>]> = [
      [this.airStep, { ...pictures, ...(effects.cornerShade && { CORNER_SAMPLES: cornerShade.samples }), ...(effects.hazeSteps > 0 && { HAZE_STEPS: effects.hazeSteps }), ...(hasSunShadows && { SUN_SHADOWS: '' }) }],
      [this.worldStep, { ...pictures, ...(effects.mirrors && surfacesAreRich && { HAS_MIRRORS: '', MIRROR_STEPS: mirrors.steps }) }],
      [this.filmStep, { ...pictures, ...(effects.motionBlur && { BLUR_SAMPLES: motionBlur.samples, FAST_AT_MOST: motionBlur.vehiclesAtMost }) }],
    ];
    for (const [step, defines] of wanted) {
      if (JSON.stringify(step.defines) === JSON.stringify(defines)) continue;
      step.defines = defines;
      step.needsUpdate = true;
    }
  }

  /** Works out the drawing programs of everything in the scene, seen or not, so that nothing stutters when it first comes into view. */
  async prepare(scene: THREE.Scene, camera: THREE.Camera): Promise<void> {
    const { renderer } = this;
    // A program depends on what it draws onto: the picture, not the screen.
    renderer.setRenderTarget(this.drawn);
    const ready = renderer.compileAsync(scene, camera);
    renderer.setRenderTarget(null);
    await ready;
  }

  private run(step: THREE.ShaderMaterial, onto: THREE.WebGLRenderTarget | null): void {
    this.renderer.setRenderTarget(onto);
    this.quad.material = step;
    this.quad.render(this.renderer);
  }

  /**
   * Picks the fast vehicles to smear. How far each one moves over the screen is worked out against `follower`, whom the
   * camera goes along with, and not from the camera's own place: that shakes on breakers and swings in turns.
   */
  private blurFastVehicles(vehicles: FastVehicle[], follower: { speedX: number; speedZ: number }): void {
    const { fastCount, fastArea, fastMiddle, fastSize, fastMove } = this.numbers;
    const { shutterSeconds } = motionBlur;
    const onScreen = new THREE.Vector3();
    let count = 0;
    for (const vehicle of vehicles) {
      if (count === motionBlur.vehiclesAtMost) break;
      const speed = Math.hypot(vehicle.speedX, vehicle.speedZ);
      const strength = THREE.MathUtils.smoothstep(speed, motionBlur.fastFromMetresPerSecond, motionBlur.fullFromMetresPerSecond);
      if (strength === 0) continue;
      const [alongX, alongZ] = [vehicle.speedX / speed, vehicle.speedZ / speed];
      const middleY = vehicle.y + vehicle.heightMetres / 2;

      const area = fastArea.value[count].set(1, 1, 0, 0);
      let isBehindCamera = false;
      for (const along of [-0.5, 0.5]) for (const across of [-0.5, 0.5]) for (const up of [0, 1]) {
        onScreen.set(vehicle.x + alongX * along * vehicle.lengthMetres - alongZ * across * vehicle.widthMetres, vehicle.y + up * vehicle.heightMetres, vehicle.z + alongZ * along * vehicle.lengthMetres + alongX * across * vehicle.widthMetres);
        const { elements } = this.worldToScreen;
        if (elements[3] * onScreen.x + elements[7] * onScreen.y + elements[11] * onScreen.z + elements[15] < 0.5) isBehindCamera = true;
        onScreen.applyMatrix4(this.worldToScreen);
        const [right, above] = [onScreen.x * 0.5 + 0.5, onScreen.y * 0.5 + 0.5];
        area.set(Math.min(area.x, right), Math.min(area.y, above), Math.max(area.z, right), Math.max(area.w, above));
      }
      // Right beside the camera its place on the screen means nothing.
      if (isBehindCamera) continue;

      const move = fastMove.value[count];
      onScreen.set(vehicle.x, middleY, vehicle.z).applyMatrix4(this.worldToScreen);
      move.set(onScreen.x, onScreen.y);
      onScreen.set(vehicle.x - (vehicle.speedX - follower.speedX) * shutterSeconds, middleY, vehicle.z - (vehicle.speedZ - follower.speedZ) * shutterSeconds).applyMatrix4(this.worldToScreen);
      move.set((move.x - onScreen.x) / 2, (move.y - onScreen.y) / 2).multiplyScalar(strength).clampLength(0, motionBlur.longestShareOfScreen);
      const [spareRight, spareAbove] = [Math.abs(move.x) / 2, Math.abs(move.y) / 2];
      area.set(area.x - spareRight, area.y - spareAbove, area.z + spareRight, area.w + spareAbove);
      if (area.z < 0 || area.x > 1 || area.w < 0 || area.y > 1) continue;
      fastMiddle.value[count].set(vehicle.x, middleY + motionBlur.fromAboveRoadMetres, vehicle.z, vehicle.heightMetres / 2);
      fastSize.value[count].set(alongX, alongZ, vehicle.lengthMetres / 2, vehicle.widthMetres / 2);
      count += 1;
    }
    fastCount.value = count;
  }

  /** Draws the scene as the camera sees it. `follower` is how fast whoever the camera follows is going. */
  draw(scene: THREE.Scene, camera: THREE.PerspectiveCamera, effects: CameraEffects, daylight: Daylight, secondsPassed: number, vehiclesOnTheMove: FastVehicle[], follower: { speedX: number; speedZ: number }): void {
    const { renderer, numbers } = this;
    updateSkyNumbers(daylight, secondsPassed);
    const { min: fullNight, max: fullDay } = film.nightBetweenSunDegrees;
    renderer.toneMappingExposure = THREE.MathUtils.lerp(film.nightExposure, film.exposure, THREE.MathUtils.smoothstep(daylight.sunDegreesUp, fullNight, fullDay));
    renderer.getDrawingBufferSize(this.size);
    numbers.sharpen.value = film.sharpenBelowScreen * THREE.MathUtils.clamp((window.devicePixelRatio - renderer.getPixelRatio()) / window.devicePixelRatio / film.sharpenFullyAtShortfall, 0, 1);
    const [width, height] = [this.size.x, this.size.y];
    if (this.drawn.width !== width || this.drawn.height !== height) {
      this.drawn.setSize(width, height);
      this.seen.setSize(width, height);
      this.air.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
      this.smoothAir.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    }

    // Never straight onto the screen: its own depth is too coarse for roads that lie a few cm apart.
    renderer.setRenderTarget(this.drawn);
    renderer.render(scene, camera);
    if (!surfacesAreRich) {
      // The Low level: only the film colours.
      this.chooseEffects(effects, false);
      numbers.seenPicture.value = this.drawn.texture;
      this.run(this.filmStep, null);
      return;
    }

    const { sun } = daylight;
    const sunShadows = sun.castShadow ? (sun.shadow.map?.depthTexture ?? null) : null;
    this.chooseEffects(effects, sunShadows !== null);
    numbers.distancePicture.value = this.drawn.depthTexture;
    numbers.drawnPicture.value = this.drawn.texture;
    numbers.cameraPlace.value.copy(camera.matrixWorld);
    numbers.cameraLens.value.copy(camera.projectionMatrix);
    numbers.logFar.value = Math.log2(camera.far + 1);
    numbers.sunDirection.value.copy(daylight.sunDirection).normalize();
    numbers.seconds.value = (numbers.seconds.value + secondsPassed) % 10000;
    numbers.dotSize.value.set(1 / this.air.width, 1 / this.air.height);
    numbers.sunShadows.value = sunShadows;
    numbers.sunPlace.value.copy(sun.shadow.matrix);
    numbers.hazeThickness.value = haze.thicknessPerMetre / Math.pow(daylight.viewReachShare, haze.weatherPower);
    numbers.rain.value = daylight.rainShare * wetnessNow();
    this.worldToScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.blurFastVehicles(vehiclesOnTheMove, follower);

    this.run(this.airStep, this.air);
    [numbers.shadePicture.value, numbers.hazePicture.value] = this.air.textures;
    this.run(this.smoothAirStep, this.smoothAir);
    [numbers.shadePicture.value, numbers.hazePicture.value] = this.smoothAir.textures;
    this.run(this.worldStep, this.seen);
    numbers.seenPicture.value = this.seen.texture;
    this.run(this.filmStep, null);
  }
}
