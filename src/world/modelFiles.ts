// Loads the model files. They are packed (tools/pack-models.ts), which three only opens when it is given the unpacker.

import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** `address` as the browser asks for it. */
export const loadModelFile = (address: string): Promise<GLTF> => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(address);
