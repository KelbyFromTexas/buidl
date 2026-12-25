// A floating origin for drawing (WebGPU). The numbers on a card are 2 mm apart at 25 km from the middle of a world, so
// things there would shake. The card gets places counted from a corner near the camera instead. The corner moves only now
// and then, so what stands still is not sent again when the camera moves. Games, physics, saves and the network keep real places.
import * as TSL from 'three/tsl';

const CELL = 512, REACH = 1024; // metres

export function floatingOrigin({ THREE, renderer }) {
  const at = new THREE.Vector3(), shift = new THREE.Matrix4();
  const view = TSL.uniform(new THREE.Matrix4()).setGroup(TSL.renderGroup).onRenderUpdate(({ camera }, self) => { self.value.multiplyMatrices(camera.matrixWorldInverse, shift); });
  const model = TSL.uniform(new THREE.Matrix4()).onObjectUpdate(({ object }, self) => {
    const e = self.value.copy(object.matrixWorld).elements;
    e[12] -= at.x; e[13] -= at.y; e[14] -= at.z;
  });
  const near = view.mul(model), several = TSL.mediumpModelViewMatrix;
  // light probes draw several directions at once; for those Three's own matrix, which knows them all
  renderer.contextNode.value.modelViewMatrix = TSL.Fn(({ camera }) => (camera.isArrayCamera && camera.cameras.length > 0 ? several : near)).once()();
  return {
    at,
    /** Before each picture. */
    follow(camera) {
      const e = camera.matrixWorld.elements;
      if (Math.max(Math.abs(e[12] - at.x), Math.abs(e[13] - at.y), Math.abs(e[14] - at.z)) <= REACH) return;
      at.set(Math.round(e[12] / CELL) * CELL, Math.round(e[13] / CELL) * CELL, Math.round(e[14] / CELL) * CELL);
      shift.makeTranslation(at);
    },
  };
}
