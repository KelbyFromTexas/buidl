#!/usr/bin/env python3
"""Build the offline reference snapshot from a reviewed local Blueprint Bin checkout.
No network, image copying, upstream code checkout, or execution of third-party scripts.
"""
import argparse, hashlib, json, pathlib, re, subprocess
parser=argparse.ArgumentParser()
parser.add_argument("checkout",type=pathlib.Path)
parser.add_argument("--revision",required=True)
parser.add_argument("--output",type=pathlib.Path,default=pathlib.Path("genie/techniques/catalog.json"))
a=parser.parse_args()
base=a.checkout.resolve()
assert re.fullmatch(r"[0-9a-f]{40}",a.revision),"Expected full pinned Git commit"
head=subprocess.check_output(["git","-C",str(base),"rev-parse","HEAD"],text=True).strip()
assert head==a.revision,"Checkout differs from requested revision"
assert not subprocess.check_output(["git","-C",str(base),"status","--porcelain","--","content","CONTENT-LICENSE.md"],text=True).strip(),"Content must be clean at pinned commit"
license_text=(base/"CONTENT-LICENSE.md").read_text(encoding="utf-8")
assert "creativecommons.org/licenses/by/4.0/" in license_text and "credit Blueprint Bin" in license_text
root=base/"content"
def load(p):
 assert p.is_file() and p.resolve().is_relative_to(root.resolve())
 return json.loads(p.read_text(encoding="utf-8"))
def pick(x,keys):return {k:x[k] for k in keys if k in x}
techniques=[];guides=[]
for p in sorted(root.glob("techniques/*/technique.json")):
 t=pick(load(p),("id","title","category","goal","summary"))
 assert t["id"]==p.parent.name
 techniques.append(t)
 for q in sorted(p.parent.glob("implementations/*.json")):
  g=load(q)
  assert g["technique"]==t["id"] and g["id"].startswith(t["id"]+"--")
  assert re.fullmatch(r"[a-z0-9][a-z0-9-]+",g["id"])
  assert re.fullmatch(r"[\w.-]+/[\w.-]+",g["repo"]) and re.fullmatch(r"[0-9a-f]{40}",g["sha"])
  # Preserve all substantive guide sections, attribution, distinction from upstream licenses,
  # and source evidence. Drop illustration prompts, image files, diagnostics/agent names.
  row=pick(g,("id","technique","variant","repo","sha","tech","license","origin","verified_at","summary","needs","mechanism","differs","contract","steps","integration","cost","risks","fixture","test","evidence"))
  if isinstance(g.get("verify"),dict):
   row["audit"]=pick(g["verify"],("score","supported","unsupported","contradicted","at"))
  guides.append(row)
goals=[pick(g,("id","title","group","techniques")) for g in load(root/"goals.json")]
packs=[pick(load(p),("id","title","summary","notes","ids")) for p in sorted(root.glob("packs/*.json"))]
tech_ids={t["id"] for t in techniques};guide_ids={g["id"] for g in guides}
assert len(tech_ids)==len(techniques) and len(guide_ids)==len(guides)
assert {g["technique"] for g in guides}==tech_ids
assert all(i in guide_ids for p in packs for i in p["ids"])
missing_goal_refs=[{"goal":goal["id"],"id":t["id"],"title":t["title"]} for goal in goals for t in goal["techniques"] if t["id"] not in tech_ids]
for goal in goals:goal["techniques"]=[t for t in goal["techniques"] if t["id"] in tech_ids]
if missing_goal_refs: print("Upstream goal references without published guides:",len(missing_goal_refs))
assert len(techniques)>=100 and len(guides)>=len(techniques)
snapshot={"schema":1,"source":{"name":"Blueprint Bin","repository":"https://github.com/portons/blueprintbin","website":"https://blueprintbin.com/","revision":head,"license":"CC-BY-4.0","licenseUrl":"https://creativecommons.org/licenses/by/4.0/","contentLicenseUrl":f"https://github.com/portons/blueprintbin/blob/{head}/CONTENT-LICENSE.md","changes":"Text-only snapshot; selected descriptive fields, no illustrations or upstream code. Data remains third-party reference material."},"techniques":techniques,"guides":guides,"goals":goals,"packs":packs,"missingGoalReferences":missing_goal_refs}
encoded=(json.dumps(snapshot,ensure_ascii=False,indent=2)+"\n").encode()
assert len(encoded)<8_000_000
a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_bytes(encoded)
print(f"{len(techniques)} techniques, {len(guides)} guides, {len(goals)} goals, {len(packs)} packs; {len(encoded)} bytes; SHA-256 {hashlib.sha256(encoded).hexdigest()}")
