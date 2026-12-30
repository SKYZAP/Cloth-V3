import core from '../../../node_modules/three/build/three.core.min.js?raw'
import main from '../../../node_modules/three/build/three.module.min.js?raw'
import orbit from 'three/examples/jsm/controls/OrbitControls.js?raw'
import gltf from 'three/examples/jsm/loaders/GLTFLoader.js?raw'
import buffers from 'three/examples/jsm/utils/BufferGeometryUtils.js?raw'

export const THREE_FILES = new Map([
  ['build/three.module.min.js', main],
  ['build/three.core.min.js', core],
  ['examples/jsm/controls/OrbitControls.js', orbit],
  ['examples/jsm/loaders/GLTFLoader.js', gltf],
  ['examples/jsm/utils/BufferGeometryUtils.js', buffers]
])
