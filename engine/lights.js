// Many local lights. A local light is a PointLight, or a SpotLight without a picture, that casts no shadow.
//
// WebGPU: the graphics card sorts them into a grid of screen tiles and depth slices, and every pixel looks only at the
// lights that reach its cell. How many there are is data, not part of the shaders, so adding one costs nothing.
// WebGL: the number of lights is part of every shader and every pixel pays for each light, so only those that matter most
// to the view are drawn. That number stays the same while they change places, so no shader is built again.

export const LIGHTS = { most: 512, tile: 64, slices: 24, perCell: 48 };
export const WEBGL_LIGHTS = { point: 16, spot: 8 };

const isLocal = (o) => (o.isPointLight || (o.isSpotLight && !o.map)) && !o.castShadow;

/** Three's clustered lighting for the game's own scene only; `isWorld(scene)` says which one that is. */
export async function clusteredLighting(isWorld, screen, stats) {
  const [{ ClusteredLighting }, { default: ClusteredLightsNode }, { Lighting }, TSL, { LampShadows }] = await Promise.all([
    import('three/addons/lighting/ClusteredLighting.js'), import('three/addons/tsl/lighting/ClusteredLightsNode.js'), import('three/webgpu'), import('three/tsl'), import('./shadows.js')]);
  const { Fn, If, Loop, Break, dot, smoothstep, positionView, directPointLight } = TSL;

  class Cells extends ClusteredLightsNode {
    /** With no lights the cells are emptied once and then left alone. */
    updateBefore(frame) {
      const { x, y } = this._bufferSize ?? { x: 0, y: 0 }, size = `${this.version} ${x} ${y}`;
      if (!this.clusteredLights.length && this.emptied === size) return;
      if (this.lamps && !frame.renderer._precompilationState) {
        this.lamps.choose(this.clusteredLights, frame.camera);
        this.lamps.render(frame);
      }
      super.updateBefore(frame);
      this.emptied = this.clusteredLights.length ? null : size;
    }
    _isClusteredLight(light) {
      return (light.isSpotLight === true && light.castShadow && !light.map && !light.colorNode) || super._isClusteredLight(light);
    }
    _updateLightsTexture(camera) {
      super._updateLightsTexture(camera);
      this.lamps?.write(this.clusteredLights, this._lightSortOrder, this._lightSortOrder.length);
    }
    /** Three's loop over the lights of a cell, with a shadow for those that have one. */
    setupLights(builder, lightNodes) {
      if (!builder.renderer.shadowMap.enabled || !builder.object.receiveShadow) return super.setupLights(builder, lightNodes);
      const lamps = this.lamps ??= new LampShadows(LIGHTS.most, stats);
      this._initGrid(builder.renderer);
      const { directDiffuse, directSpecular } = builder.context.reflectedLight;
      directDiffuse.toStack(); directSpecular.toStack();
      Object.getPrototypeOf(ClusteredLightsNode.prototype).setupLights.call(this, builder, lightNodes);
      Fn(() => {
        Loop(this.maxLightsPerCluster, ({ i }) => {
          const index = this._getTile(i);
          If(index.equal(0), () => { Break(); });
          const { color, decay, viewPosition, distance, spotDirection, spotOffset } = this._getLightData(index.sub(1));
          const lightVector = viewPosition.sub(positionView);
          const cone = smoothstep(0, 1, dot(lightVector.normalize(), spotDirection).sub(spotOffset)).toVar();
          If(distance.equal(0).or(dot(lightVector, lightVector).lessThanEqual(distance.mul(distance))).and(cone.greaterThan(0)), () => {
            cone.mulAssign(lamps.lit(index.sub(1), lightVector.length()));
            builder.lightsNode.setupDirectLight(builder, this, directPointLight({ color: color.mul(cone), lightVector, cutoffDistance: distance, decayExponent: decay }));
          });
        });
      }, 'void')();
    }
    dispose() { this.lamps?.dispose(); super.dispose(); }
  }

  /** For baking light probes, which looks from many places at once: no grid, every pixel goes through all lamps. */
  class Every extends Cells {
    constructor(...sizes) { super(...sizes); this._cameraViewMatrix = TSL.cameraViewMatrix; }
    setLights(lights) { return super.setLights(this.extra?.length ? [...lights, ...this.extra] : lights); }
    updateSize() {}
    updateBefore({ camera, renderer }) {
      this._updateLightsTexture(camera);
      renderer._textures.updateTexture(this._lightsTexture); // things that stand still would not send it to the card
    }
    setupLights(builder, lightNodes) {
      const { directDiffuse, directSpecular } = builder.context.reflectedLight;
      directDiffuse.toStack(); directSpecular.toStack();
      Object.getPrototypeOf(ClusteredLightsNode.prototype).setupLights.call(this, builder, lightNodes);
      Fn(() => {
        Loop({ start: 0, end: this._lightsCount, type: 'int', condition: '<' }, ({ i }) => {
          const { color, decay, viewPosition, distance, spotDirection, spotOffset } = this._getLightData(i), lightVector = viewPosition.sub(positionView);
          const cone = smoothstep(0, 1, dot(lightVector.normalize(), spotDirection).sub(spotOffset)).toVar();
          If(distance.equal(0).or(dot(lightVector, lightVector).lessThanEqual(distance.mul(distance))).and(cone.greaterThan(0)), () => {
            builder.lightsNode.setupDirectLight(builder, this, directPointLight({ color: color.mul(cone), lightVector, cutoffDistance: distance, decayExponent: decay }));
          });
        });
      }, 'void')();
    }
  }

  return new class extends ClusteredLighting {
    baking = null; // { lamps: more lamps than the scene shows } while probes.js draws
    createNode(lights = []) {
      // Made for the whole screen at once: a buffer that has to grow later means building every shader again.
      return new Cells(LIGHTS.most, LIGHTS.tile, LIGHTS.slices, LIGHTS.perCell).setLights(lights).setSize(screen.width, screen.height);
    }
    getNode(scene) {
      if (this.baking && isWorld(scene)) {
        this.every ??= new Every(LIGHTS.most, LIGHTS.tile, LIGHTS.slices, LIGHTS.perCell);
        this.every.extra = this.baking.lamps;
        return this.every;
      }
      if (scene.isScene !== true || isWorld(scene)) return super.getNode(scene);
      return (this.plain ??= new Lighting()).getNode(scene);
    }
  }();
}

/** Makes a WebGLRenderer draw `world` with at most WEBGL_LIGHTS local lights: those in view first, then the nearest. */
export function limitLights({ THREE, renderer, world, limit = WEBGL_LIGHTS }) {
  const render = renderer.render.bind(renderer), stats = { local: 0, drawn: 0 };
  const view = new THREE.Frustum(), matrix = new THREE.Matrix4(), ball = new THREE.Sphere(), eye = new THREE.Vector3();
  const rank = (light) => {
    // without a range a light reaches as far as it can still be seen
    const reach = light.distance || Math.sqrt(light.intensity * 100);
    ball.set(ball.center.setFromMatrixPosition(light.matrixWorld), reach);
    return Math.max(0, ball.center.distanceTo(eye) - reach) + (light.intensity > 0 && view.intersectsSphere(ball) ? 0 : 1e6);
  };
  const choose = (lights, most, off) => {
    if (lights.length <= most) return;
    const ranks = new Map(lights.map((l) => [l, rank(l)]));
    lights.sort((a, b) => ranks.get(a) - ranks.get(b) || a.id - b.id);
    for (const light of lights.slice(most)) off.push([light, light.layers.mask]);
  };
  renderer.render = (scene, camera) => {
    if (scene !== world) return render(scene, camera);
    const point = [], spot = [], off = [];
    scene.traverseVisible((o) => { if (o.isLight && isLocal(o) && o.layers.test(camera.layers)) (o.isSpotLight ? spot : point).push(o); });
    if (point.length > limit.point || spot.length > limit.spot) {
      scene.updateMatrixWorld(); camera.updateMatrixWorld();
      eye.setFromMatrixPosition(camera.matrixWorld);
      view.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      choose(point, limit.point, off); choose(spot, limit.spot, off);
    }
    stats.local = point.length + spot.length; stats.drawn = stats.local - off.length;
    for (const [light] of off) light.layers.mask = 0; // unlike `visible`, this leaves what hangs on the light alone
    try { return render(scene, camera); } finally { for (const [light, mask] of off) light.layers.mask = mask; }
  };
  return stats;
}
