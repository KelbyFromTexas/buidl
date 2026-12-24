// @buidl-art {"version":1,"style":"Open, sunlit meadow; a neutral canvas for the creator.","palette":{"base":"#79aa5b","secondary":"#6fa6c9","accent":"#d5e3a6","goal":"#ffe0af","danger":"#c96947"},"forms":"Unobstructed grassland, broad sky, light local vegetation. No predefined structures or objectives.","lighting":"Analytic daylight, local sun shadows and atmospheric distance.","motion":"Natural blended gait and stable foot contact.","effects":"Restrained atmospheric depth.","audio":"Silent by default.","hud":"Keep the creator's world clear for their own UI."}
let terrain;
export default {
  title:'Open field',
  setup(world) {
    // Only nearby chunks are rendered. The full finite coordinate space is
    // available immediately for placement, deterministic collision and travel.
    terrain=world.largeWorld.build({areaSquareMiles:1000,seed:1337,relief:0,baseHeight:0,appearance:'meadow',terrainBlend:{distance:120},surfaceTint:0xc2e0ae,vegetation:{rings:2,density:56,cellsPerUpdate:2},chunkMeters:256,detailStep:8,viewRings:2,chunksPerUpdate:2});
    // Match the analytic sun angle and native cascaded directional light.
    world.atmospherics.configure({sunElevation:38,sunAzimuth:38,turbidity:2.1,cloudCover:.3,wind:.016,fogDensity:.0025,fogHeight:37,fogColor:0xbcd0d0});
    world.lighting.configure({preset:'daylight',direction:[.485,.616,.621],intensity:2.7,ambient:.3,indirect:.85,distance:100,softness:2});
    world.anim.configureLocomotion({enabled:true,footIK:true,motionMatch:true});
    world.controller.mode='third';
    world.controller.action=false;
    world.me.pos.y=terrain.heightAt(world.me.pos.x,world.me.pos.z);
    world.me.vel.set(0,0,0);
    world.graphics.configure({preserveArt:true,ambientOcclusion:true,occlusionRadius:.65,occlusionStrength:.5});
    // Local presentation only. Every player retains the same room authority
    // and absolute coordinates, including when they build far from spawn.
    world.interest.configure({enabled:true,avatarDistance:300,thingDistance:250,hysteresis:.15});

  },
  update() {},
};
