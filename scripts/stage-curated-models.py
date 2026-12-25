import argparse, json, hashlib, struct, subprocess, pathlib, concurrent.futures, io, math, re
from PIL import Image
from urllib.parse import urlparse
# Explicit maintainer-only operation; nothing in the runtime imports this script.
# Outputs assets and review metadata to a staging directory, never edits live catalog.
parser = argparse.ArgumentParser(description='Stage verified Poly Haven CC0 PBR models for review')
parser.add_argument('--out', required=True, type=pathlib.Path)
parser.add_argument('models', nargs='+')
args = parser.parse_args()
names = list(dict.fromkeys(args.models))
if len(names) > 24 or any(not re.fullmatch(r'[A-Za-z0-9_]{1,100}', name) for name in names):
    parser.error('Provide 1–24 asset slugs from the original provider (not URLs)')
cache = args.out
cache.mkdir(parents=True, exist_ok=True)

def require(condition, reason):
    if not condition:
        raise ValueError(reason)

def get(url, expected=None):
    require(urlparse(url).scheme=='https' and urlparse(url).netloc in ('api.polyhaven.com','dl.polyhaven.org'), 'Unapproved provider URL')
    file=cache/hashlib.sha256(url.encode()).hexdigest()
    if file.exists(): data=file.read_bytes()
    else:
        data=subprocess.check_output(['curl','-fsS','--proto','=https','--max-time','35','--retry','1','--max-filesize','12582912','-A','Pump Engine curated asset maintainer',url],stderr=subprocess.PIPE)
        file.write_bytes(data)
    if expected:
        require(len(data)==expected['size'] and hashlib.md5(data).hexdigest()==expected['md5'], 'Source hash/size mismatch: '+url)
    require(len(data)<=12*1024*1024, 'Source file too large')
    return data
assets = json.loads(get('https://api.polyhaven.com/assets?t=models'))

def matrix(n):
    if 'matrix' in n:return n['matrix']
    x,y,z,w=n.get('rotation',[0,0,0,1]);sx,sy,sz=n.get('scale',[1,1,1]);tx,ty,tz=n.get('translation',[0,0,0])
    return [(1-2*(y*y+z*z))*sx,2*(x*y+z*w)*sx,2*(x*z-y*w)*sx,0,2*(x*y-z*w)*sy,(1-2*(x*x+z*z))*sy,2*(y*z+x*w)*sy,0,2*(x*z+y*w)*sz,2*(y*z-x*w)*sz,(1-2*(x*x+y*y))*sz,0,tx,ty,tz,1]
def mul(a,b):
    return [sum(a[k*4+i]*b[j*4+k] for k in range(4)) for j in range(4) for i in range(4)]
def bounds(g):
    mn=[math.inf]*3;mx=[-math.inf]*3
    def visit(i,parent):
        n=g['nodes'][i]; m=mul(parent,matrix(n))
        if 'mesh' in n:
            for p in g['meshes'][n['mesh']]['primitives']:
                a=g['accessors'][p['attributes']['POSITION']]
                for x in [a['min'][0],a['max'][0]]:
                    for y in [a['min'][1],a['max'][1]]:
                        for z in [a['min'][2],a['max'][2]]:
                            v=[m[j]*x+m[j+4]*y+m[j+8]*z+m[j+12] for j in range(3)]
                            for j in range(3):mn[j]=min(mn[j],v[j]);mx[j]=max(mx[j],v[j])
        for c in n.get('children',[]):visit(c,m)
    for n in g['scenes'][g.get('scene',0)]['nodes']:visit(n,matrix({}))
    return [round(b-a,4) for a,b in zip(mn,mx)]
def pack(name):
    try:
        meta=assets[name]
        files=json.loads(get('https://api.polyhaven.com/files/'+name))
        entry=files['gltf']['1k']['gltf']; inc=entry['include']; used=[]
        def fetch(f):
            data=get(f['url'],f);used.append({k:f[k] for k in ('url','md5','size')});return data
        g=json.loads(fetch(entry))
        require(g['asset']['version']=='2.0', 'Not glTF 2.0')
        require(len(g['buffers'])==1 and not g.get('animations') and not g.get('skins'), 'Requires static single-buffer mesh')
        require(not g.get('extensionsRequired'), 'Required extension unsupported')
        # preserve identical mesh bytes and all authored material properties
        buf=g['buffers'][0]; binary=bytearray(fetch(inc[buf['uri']]))
        del buf['uri']
        for img in g['images']:
            src=fetch(inc[img['uri']]); im=Image.open(io.BytesIO(src))
            require(0 < im.width <= 1024 and 0 < im.height <= 1024, 'Expected 1K source texture')
            if im.format=='JPEG':
                out=io.BytesIO();im.convert('RGB').save(out,format='JPEG',quality=88,subsampling=0);data=out.getvalue();mime='image/jpeg'
            elif im.format=='PNG':data=src;mime='image/png'
            else:raise ValueError('unsupported image '+str(im.format))
            binary.extend(b'\0'*((-len(binary))%4)); offset=len(binary);binary.extend(data)
            img['bufferView']=len(g['bufferViews']);img['mimeType']=mime;del img['uri']
            g['bufferViews'].append({'buffer':0,'byteOffset':offset,'byteLength':len(data)})
        triangles=sum(round(g['accessors'][p.get('indices',p['attributes']['POSITION'])]['count']/3) for m in g['meshes'] for p in m['primitives'])
        dimensions=bounds(g)
        require(all(0.001<d<60 for d in dimensions), 'Invalid model bounds')
        require(0<triangles<120000, 'Model exceeds triangle budget')
        require(any(m.get('normalTexture') and m.get('pbrMetallicRoughness',{}).get('baseColorTexture') and m['pbrMetallicRoughness'].get('metallicRoughnessTexture') for m in g['materials']) and len(g['images'])>=3, 'Incomplete PBR maps')
        def has_uri(value):
            if isinstance(value, dict):
                return 'uri' in value or any(has_uri(v) for v in value.values())
            if isinstance(value, list):
                return any(has_uri(v) for v in value)
            return False
        require(not has_uri(g), 'Model contains a remaining external reference')
        binary.extend(b'\0'*((-len(binary))%4));buf['byteLength']=len(binary)
        js=json.dumps(g,separators=(',',':'),ensure_ascii=False).encode();js+=b' '*((-len(js))%4)
        data=struct.pack('<4sII',b'glTF',2,12+8+len(js)+8+len(binary))+struct.pack('<I4s',len(js),b'JSON')+js+struct.pack('<I4s',len(binary),b'BIN\0')+binary
        require(len(data)<4*1024*1024, 'GLB exceeds 4 MiB staging budget')
        sha=hashlib.sha256(data).hexdigest()
        info={'id':name.replace('_','-'),'title':meta['name'],'kind':'model','assetId':sha[:32]+'.glb','bytes':len(data),'sha256':sha,'license':'CC0-1.0','licenseUrl':'https://polyhaven.com/license','source':'https://polyhaven.com/a/'+name,'credit':', '.join(meta['authors'])+' / Poly Haven','tags':list(dict.fromkeys(meta['categories'][:2]+meta['tags'][:4])),'sourceFiles':used,'dimensions':dimensions,'triangles':triangles}
        (cache/info['assetId']).write_bytes(data)
        print('OK',name,len(data),triangles,dimensions,flush=True);return info
    except Exception as e: print('FAIL',name,str(e)[:150],flush=True);return None
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
    results=[x for x in ex.map(pack,names) if x]
(cache/'results.json').write_text(json.dumps(results,indent=2) + '\n')
if len(results) != len(names):
    raise SystemExit('Some assets failed validation or acquisition; review successful entries only.')
