import {createServer} from 'vite'
import mysql from '../server/node_modules/mysql2/promise.js'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const file=process.argv[2]
const {schools}=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
const vite=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
const {INSTITUTIONS}=await vite.ssrLoadModule('/src/constants/institutions.ts')
const {resolveDirectory}=await vite.ssrLoadModule('/src/constants/directoryReview.ts')
const {schoolGuide}=await vite.ssrLoadModule('/src/constants/schoolGuides.ts')
await vite.close()
const db=await mysql.createConnection({host:'127.0.0.1',database:process.env.DIRECTORY_DB||'tilmid_directory_local',user:'root'})
const filled=v=>v!=null&&(!Array.isArray(v)||v.length>0)&&(typeof v!=='string'||v.trim()!=='')
const clean=v=>Array.isArray(v)?v.filter(filled).map(clean):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([,x])=>filled(x)).map(([k,x])=>[k,clean(x)])):v
const esc=v=>String(typeof v==='object'?JSON.stringify(v):v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const stringify=v=>JSON.stringify(Array.isArray(v)?v.slice().sort():v)
const apply=process.argv.includes('--apply')
mkdirSync('.private',{recursive:true})
try{
 if(apply)await db.beginTransaction()
 const lock=apply?' FOR UPDATE':''
 const [rows]=await db.query('SELECT slug,verified_at verifiedAt,patch FROM directory_reviews ORDER BY slug'+lock)
 const [catalog]=await db.query('SELECT slug,domains FROM directory_schools ORDER BY slug'+lock)
 const [scores]=await db.query('SELECT * FROM directory_thresholds ORDER BY slug,campus,year'+lock)
 const site=resolveDirectory(INSTITUTIONS,rows.map(r=>({...r,patch:JSON.parse(r.patch),thresholds:scores.filter(t=>t.slug===r.slug)})),true)
 assert.equal(new Set(schools.map(x=>x.id)).size,schools.length)
 assert.equal(schools.length,site.length)
 const drafts=schools.map(raw=>{
  const x=clean(raw),s=site.find(i=>i.slug===x.id),c=catalog.find(i=>i.slug===x.id)
  assert(s&&c&&s.isNetwork===x.isNetwork,x.id)
  assert(['apres_bac','bac_plus_2','bac_plus_3'].includes(x.about.accessLevel))
  assert(['bonne','moyenne','famille','faible'].includes(x.quality.confidence))
  assert([...(x.sources??[]),x.officialWebsite,...x.campuses.map(c=>c.website)].filter(Boolean).every(url=>/^https?:\/\//i.test(url)))
  const additions={},differences=[],missing=[]
  function check(key,old,value,field=key){
    if(!filled(value)||stringify(old)===stringify(value))return
    if(!filled(old)&&field){ additions[field]=value;differences.push([key,'',value,'Compléter']) }
    else differences.push([key,old??'',value,'Conserver'])
  }
  for(const k of ['nameFr','nameAr','acronym','type','cities','officialWebsite','acceptedBacs'])check(k,s[k],x[k])
  check('domains',JSON.parse(c.domains),x.domains,null)
  check('university',s.authorities?.join(' · '),x.university)
  check('description',s.description??schoolGuide(s,s,false).intro,x.description)
  check('programs',s.programs?.map(p=>({name:p.name.fr,diploma:p.degree,durationYears:p.duration})),x.programs,'courses')
  check('careers',s.careers?.map(v=>v.fr),x.careers,'careerNames')
  for(const [k,v] of Object.entries(x.about)){
   const field=({feesMinMAD:'feesMin',feesMaxMAD:'feesMax'})[k]??k
   check('about.'+k,k==='diplomas'?s.degrees:s[field],v,field)
  }
  for(const child of x.campuses??[]){
   const current=s.campuses.find(k=>k.slug===child.id)
   if(!current){missing.push(child.id);differences.push([child.id,'',child.city,'Hors catalogue']);continue}
   const prefix=child.id+'.'
   check(prefix+'name',current.name,child.name,null);check(prefix+'city',current.city,child.city,null)
   check(prefix+'website',current.officialWebsite??s.officialWebsite??additions.officialWebsite,child.website,'website:'+child.id)
   check(prefix+'preselectionThreshold2026',current.thresholds?.find(t=>t.year===2026)?.score,child.preselectionThreshold2026,null)
  }
  return {id:x.id,source:x,additions,differences,missing}
 })
 const hash=createHash('sha256').update(JSON.stringify([rows,catalog,scores,drafts])).digest('hex')
 const diff=drafts.flatMap(x=>x.differences)
 const stats=Object.fromEntries(Object.entries(Object.groupBy(diff,r=>r[3])).map(([k,v])=>[k,v.length]))
 console.log(stats,'Fiches avec écarts',drafts.filter(x=>x.differences.some(r=>r[3]==='Conserver')).length,'Confiance faible',drafts.filter(x=>x.source.quality.confidence==='faible').length)
 console.log('Ajouts',Object.fromEntries(Object.entries(Object.groupBy(diff.filter(r=>r[3]==='Compléter'),r=>r[0].includes('.website')?'campus.website':r[0])).map(([k,v])=>[k,v.length])))
 if(!apply){
 const html=`<!doctype html><html lang="fr"><meta charset="utf-8"><title>Tilmid · Comparaison avant import</title><style>body{max-width:1120px;margin:auto;padding:36px 16px;font:16px/1.5 system-ui;color:#132243}h1,b{color:#1026c5}input{width:90%;padding:12px;margin:18px 0}details{border-top:1px solid #ccd6e5;padding:14px 0}summary{cursor:pointer;font-weight:650}table{width:100%;table-layout:fixed;border-collapse:collapse}td,th{vertical-align:top;text-align:left;padding:10px;overflow-wrap:anywhere;border-bottom:1px solid #def}th{background:#eff5ff}td:first-child,td:last-child,th:first-child,th:last-child{width:15%}em{color:#b32417}</style><h1>Tilmid · Comparaison avant import</h1><p>${drafts.length} fichhes · ${stats.Compléter} ajouts proposés · ${stats.Conserver} écarts conservés · ${stats['Hors catalogue']} campus hors catalogue</p><p>Les valeurs identiques ou vides sont omises. Les listes existantes restent entières. Les descriptions affichées et les diplômes calculés sont protégés. Les informations de contrôle restent privées.</p><input placeholder="Rechercher une école ou un identifiant" oninput="document.querySelectorAll('details').forEach(d=>d.hidden=!d.querySelector('summary').innerText.toLowerCase().includes(this.value.toLowerCase()))">${drafts.map(d=>`<details><summary>${esc(d.source.nameFr)} · ${esc(d.id)} · <em>${esc(d.source.quality.confidence)}</em></summary><table><tr><th>Champ</th><th>Site actuel</th><th>Fichier reçu</th><th>Action</th></tr>${d.differences.map(r=>'<tr>'+r.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')}</table></details>`).join('')}</html>`.replace('fichhes','fiches')
 writeFileSync('.private/comparaison-ecoles.html',html)
 writeFileSync('.private/comparaison-ecoles.sha256',hash)
 }else{
 assert.equal(hash,readFileSync('.private/comparaison-ecoles.sha256','utf8'),'Comparaison périmée')
 for(const d of drafts)await db.execute('INSERT INTO directory_imports(slug,payload,additions,differences) VALUES(?,?,?,?)',[d.id,JSON.stringify(d.source),JSON.stringify(d.additions),JSON.stringify(d.differences)])
 await db.commit()
 console.log('Brouillons enregistrés',drafts.length)
 }
}finally{if(apply)await db.rollback();await db.end()}