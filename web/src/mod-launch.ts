// Only public catalog IDs travel in links; the user's private draft stays in sessionStorage.
const idPattern=/^[a-z][a-z0-9-]{0,31}\.[a-z][a-z0-9-]{0,63}$/;
export function modLaunchIds(search:string):string[]{
  const raw=new URLSearchParams(search).get('mods')??'';
  if(raw.length>900)return [];
  return [...new Set(raw.split(',').filter(x=>idPattern.test(x)))].slice(0,8);
}
export function modStarterWish(ids:string[]):string {
  const clean=[...new Set(ids.filter(x=>idPattern.test(x)))].slice(0,8);
  if(!clean.length)return '';
  return 'Use these built-in gameplay mods as foundations: '+clean.join(', ')+'. Hook them to actual player input, a coherent scene and UI, implement the real objective loop, and test the result. Preserve existing mechanics when adding them.';
}
export function modStarterPath(ids:string[]):string{
  return '/create?'+new URLSearchParams({mods:[...new Set(ids.filter(x=>idPattern.test(x)))].slice(0,8).join(',')}).toString();
}
export function appendModWish(current:string,addition:string):string|undefined{
  if(!addition||current.includes(addition))return current;
  const result=current.trim()?current+'\n\n'+addition:addition;
  return result.length<=2000?result:undefined;
}
