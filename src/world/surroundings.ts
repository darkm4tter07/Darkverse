// The small picture of the world around that glass, paint, metal and wet things mirror: sky, a skyline and the ground.
// It is not the real street (puddles show that, see cameraPicture.ts); redrawn now and then as the light changes.
// Numbers: data/config/camera-look.json → surroundings.

import * as THREE from 'three';
import { cameraLook } from '../config/worldConfig';
import { surfacesAreRich } from './surfaces';

const rules = cameraLook.surroundings;

export class Surroundings {
  private readonly scene = new THREE.Scene();
  private readonly painter: THREE.PMREMGenerator;
  private readonly numbers = {
    skyColour: { value: new THREE.Color() },
    hazeColour: { value: new THREE.Color() },
    groundColour: { value: new THREE.Color() },
    sunColour: { value: new THREE.Color() },
    sunDirection: { value: new THREE.Vector3() },
  };
  private current: THREE.WebGLRenderTarget | null = null;
  private secondsSinceDrawn = Infinity;

  constructor(renderer: THREE.WebGLRenderer) {
    this.painter = new THREE.PMREMGenerator(renderer);
    const dome = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: this.numbers,
      vertexShader: 'varying vec3 vWay; void main() { vWay = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec3 vWay;
        uniform vec3 skyColour;
        uniform vec3 hazeColour;
        uniform vec3 groundColour;
        uniform vec3 sunColour;
        uniform vec3 sunDirection;
        void main() {
          vec3 way = normalize(vWay);
          vec3 colour = mix(skyColour, hazeColour, exp(-max(way.y, 0.0) * 4.0));
          colour += sunColour * pow(max(dot(way, sunDirection), 0.0), 60.0) * 1.5;
          // Houses all round, each a little taller or lower than the next.
          float house = floor(atan(way.z, way.x) * 4.5);
          float roof = sin(radians(${rules.skylineDegrees.toFixed(1)})) * (0.55 + 0.45 * fract(sin(house * 12.9898) * 43758.5453));
          vec3 walls = mix(groundColour, hazeColour, 0.35) * ${rules.skylineBrightness.toFixed(2)} * (0.7 + 0.6 * fract(sin(house * 78.233) * 9631.7));
          colour = mix(walls, colour, smoothstep(roof - 0.01, roof + 0.01, way.y));
          gl_FragColor = vec4(mix(groundColour, colour, smoothstep(-0.03, 0.0, way.y)), 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), dome));
  }

  /** Call every frame; it redraws only every few seconds. */
  update(scene: THREE.Scene, skyColour: THREE.Color, hazeColour: THREE.Color, light: THREE.DirectionalLight, ambient: THREE.HemisphereLight, sunDirection: THREE.Vector3, secondsPassed: number): void {
    if (!surfacesAreRich) return;
    this.secondsSinceDrawn += secondsPassed;
    if (this.secondsSinceDrawn < rules.redrawEverySeconds) return;
    this.secondsSinceDrawn = 0;
    this.numbers.skyColour.value.copy(skyColour);
    this.numbers.hazeColour.value.copy(hazeColour);
    this.numbers.sunColour.value.copy(light.color).multiplyScalar(light.intensity);
    this.numbers.sunDirection.value.copy(sunDirection).normalize();
    this.numbers.groundColour.value.copy(ambient.groundColor).multiplyScalar(ambient.intensity * 0.25);
    const redrawn = this.painter.fromScene(this.scene, 0, 0.1, 20);
    this.current?.dispose();
    this.current = redrawn;
    scene.environment = redrawn.texture;
    scene.environmentIntensity = rules.strength;
  }
}
