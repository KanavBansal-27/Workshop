// Copies three.js (r169) into runtime/vendor so generated pages work offline with no build step.
import { cpSync, mkdirSync } from 'node:fs';
const src = 'node_modules/three';
mkdirSync('runtime/vendor/three/addons/controls', { recursive: true });
// the minified build under the usual name: same code, half the size to read and compile
cpSync(`${src}/build/three.module.min.js`, 'runtime/vendor/three/three.module.js');
cpSync(`${src}/examples/jsm/controls/OrbitControls.js`, 'runtime/vendor/three/addons/controls/OrbitControls.js');
mkdirSync('runtime/vendor/three/addons/environments', { recursive: true });
cpSync(`${src}/examples/jsm/environments/RoomEnvironment.js`, 'runtime/vendor/three/addons/environments/RoomEnvironment.js');
cpSync(`${src}/LICENSE`, 'runtime/vendor/three/LICENSE');
console.log('three.js vendored into runtime/vendor/three');
