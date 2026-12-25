import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
  defaultProfileCustomization,normalizeProfileCustomization,
  PROFILE_BANNERS,PROFILE_PATTERNS,PROFILE_THEMES,PROFILE_TEXT_LIMITS,
} from '../sdk/profile-customization.ts';
import {createProfileCustomization} from '../server/social/profile-customization.ts';
const own='g_player_one',other='did:privy:player-two';
const status=(code:number)=>(e:any)=>e?.status===code;

test('profile defaults are clean, separately allocated and private by default',()=>{
  const db=new DatabaseSync(':memory:');try{
    const custom=createProfileCustomization(db);
    const first=custom.get(own);
    assert.deepEqual(first,defaultProfileCustomization());
    assert.equal(first.showGames,false);assert.equal(first.showTeams,false);
    first.bio='not saved';first.showGames=true;
    assert.deepEqual(custom.get(own),defaultProfileCustomization());
    assert.deepEqual(custom.get(other),defaultProfileCustomization());
    assert.equal(Number(db.prepare('SELECT count(*) n FROM social_profile_customization').get()?.n),0);
  }finally{db.close();}
});
test('own appearance persists independently, with exact opt-ins and reset to defaults',()=>{
  const dir=mkdtempSync(path.join(tmpdir(),'pump-profile-customization-'));
  const file=path.join(dir,'social.sqlite');let db=new DatabaseSync(file);
  try{
    let custom=createProfileCustomization(db);
    const input={...defaultProfileCustomization(),bio:'  Builder & explorer\r\n猫 🐱  ',tagline:'  Puzzle worlds ',pronouns:'they/them',banner:'sunset',pattern:'diagonal',theme:'ember',accent:'#ABCDEF',showGames:true,showTeams:false};
    const saved=custom.set(own,input);
    assert.equal(saved.bio,'Builder & explorer\n猫 🐱');
    assert.equal(saved.tagline,'Puzzle worlds');assert.equal(saved.accent,'#abcdef');
    assert.equal(saved.showGames,true);assert.equal(saved.showTeams,false);
    assert.deepEqual(custom.get(other),defaultProfileCustomization());
    custom.set(other,{...defaultProfileCustomization(),bio:'Other creator',showTeams:true});
    db.close();db=new DatabaseSync(file);custom=createProfileCustomization(db);
    assert.deepEqual(custom.get(own),saved);
    assert.equal(custom.get(other).bio,'Other creator');
    assert.equal(custom.get(other).showGames,false);assert.equal(custom.get(other).showTeams,true);
    custom.set(own,defaultProfileCustomization());
    assert.deepEqual(custom.get(own),defaultProfileCustomization());
    assert.equal(Number(db.prepare('SELECT count(*) n FROM social_profile_customization WHERE user=?').get(own)?.n),0);
    assert.equal(custom.get(other).bio,'Other creator');
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('strict appearance schema prevents extra fields, arbitrary URLs/CSS and implicit opt-ins',()=>{
  const db=new DatabaseSync(':memory:');try{
    const custom=createProfileCustomization(db),defaults=defaultProfileCustomization();
    const previous=custom.set(own,{...defaults,tagline:'Original'});
    const missing={...defaults} as Record<string,unknown>;delete missing.showTeams;
    for(const invalid of [
      null,[],{},missing,{...defaults,user:other},{...defaults,public:true},{...defaults,banner:'https://example.com/p.png'},
      {...defaults,banner:'url(javascript:alert(1))'},{...defaults,theme:'background:url(https://example.com)'},
      {...defaults,pattern:'arbitrary'},{...defaults,accent:'red'},{...defaults,accent:'#abc'},
      {...defaults,accent:'#123456;background:url(https://example.com)'},{...defaults,accent:'#123456\n'},
      {...defaults,showGames:'true'},{...defaults,showTeams:1},{...defaults,bio:'x'.repeat(281)},
      {...defaults,tagline:'x'.repeat(81)},{...defaults,pronouns:'x'.repeat(41)},
      {...defaults,tagline:'Line\nBreak'},{...defaults,bio:'Control\u0000'},{...defaults,bio:'Bidi\u202e'},
      {...defaults,pronouns:'Lone\ud800'},{...defaults,bio:7},Object.assign(Object.create({bio:'inherited'}),defaults),
    ]){
      assert.throws(()=>custom.set(own,invalid),status(400),JSON.stringify(invalid));
      assert.deepEqual(custom.get(own),previous);
    }
    assert.throws(()=>custom.get('../escape'),status(400));assert.throws(()=>custom.set('',defaults),status(400));
    // HTML-like text stays inert plain text rather than a visual preset.
    assert.equal(custom.set(own,{...defaults,bio:'I <3 cats; <script>text</script>'}).bio,'I <3 cats; <script>text</script>');
  }finally{db.close();}
});
test('all named visual presets and bounded text are accepted, malformed CSS bytes are not',()=>{
  const defaults=defaultProfileCustomization();
  for(const [banner] of PROFILE_BANNERS)assert.equal(normalizeProfileCustomization({...defaults,banner}).banner,banner);
  for(const [pattern] of PROFILE_PATTERNS)assert.equal(normalizeProfileCustomization({...defaults,pattern}).pattern,pattern);
  for(const [theme,_,accent] of PROFILE_THEMES)assert.equal(normalizeProfileCustomization({...defaults,theme,accent}).theme,theme);
  for(const field of Object.keys(PROFILE_TEXT_LIMITS) as (keyof typeof PROFILE_TEXT_LIMITS)[]){
    const exact='x'.repeat(PROFILE_TEXT_LIMITS[field]);
    assert.equal(normalizeProfileCustomization({...defaults,[field]:exact})[field],exact);
  }
  assert.throws(()=>normalizeProfileCustomization({...defaults,accent:'#00GG00'}));
});
