// @buidl-art {"version":1,"style":"Open, sunlit meadow; a neutral canvas for the creator.","palette":{"base":"#79aa5b","secondary":"#6fa6c9","accent":"#d5e3a6","goal":"#ffe0af","danger":"#c96947"},"forms":"Unobstructed grassland, broad sky, light local vegetation. No predefined structures or objectives.","lighting":"Analytic daylight, local sun shadows and atmospheric distance.","motion":"Natural blended gait and stable foot contact.","effects":"Restrained atmospheric depth.","audio":"Silent by default.","hud":"Keep the creator's world clear for their own UI."}
let terrain;
export default {
  title:'Open field',
  setup(world) {
    // Only nearby chunks are rendered. The full finite coordinate space is
    // available immediately for placement, deterministic collision and travel.
    terrain=world.largeWorld.openField();
    world.controller.mode='third';
    world.controller.action=false;
    world.me.pos.y=terrain.heightAt(world.me.pos.x,world.me.pos.z);
    world.me.vel.set(0,0,0);
    // Local presentation only. Every player retains the same room authority
    // and absolute coordinates, including when they build far from spawn.
    world.interest.configure({enabled:true,avatarDistance:300,thingDistance:250,hysteresis:.15});

  },
  update() {},
};
