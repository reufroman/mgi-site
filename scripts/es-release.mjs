// Spanish-only release candidate. Ships new /es/ files only; every file already
// live must stay byte-identical. Gated by src/data/es-release.json, which binds
// Reu's release authorization to the exact rendered Spanish bytes.
//
//   node scripts/es-release.mjs build                 build Spanish pages for production
//   node scripts/es-release.mjs hash                  print the Spanish output hash to authorize
//   node scripts/es-release.mjs assemble <live> <out> copy live artifact + /es/ into <out>, verify
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';

const ORIGIN='https://mgiheatingandair.com';
const dist='dist-review';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const walk=(base,rel='')=>fs.existsSync(path.join(base,rel))?fs.readdirSync(path.join(base,rel),{withFileTypes:true}).flatMap(d=>d.isDirectory()?walk(base,path.join(rel,d.name)):[path.join(rel,d.name)]).sort():[];

function esFiles(){
  const pages=walk(dist,'es');
  if(!pages.length)throw Error('No Spanish output: run build first');
  const assets=new Set();
  for(const f of pages.filter(f=>f.endsWith('.html'))){
    const html=fs.readFileSync(path.join(dist,f),'utf8');
    if(!/<html lang="es"/.test(html))throw Error('Not Spanish: '+f);
    if(/Revisión privada|mgi-review\.invalid/.test(html))throw Error('Review output leaked: '+f);
    if(!/data-google-call-measurement/.test(html)||!html.includes('GTM-5NWW55ZN'))throw Error('Measurement missing: '+f);
    if(/STWidgetManager|webscheduler/.test(html))throw Error('Scheduler widget on Spanish page: '+f);
    for(const m of html.matchAll(/(?:src|href)="\/(_astro\/[^"?#]+)"/g))assets.add(m[1]);
  }
  for(const a of assets){if(!fs.existsSync(path.join(dist,a)))throw Error('Missing asset '+a);
    // Pull in chunks a module imports so the Spanish bundle is complete.
    if(a.endsWith('.js'))for(const m of fs.readFileSync(path.join(dist,a),'utf8').matchAll(/["']\.\/([\w.-]+\.js)["']/g))assets.add('_astro/'+m[1]);}
  return [...pages,...assets].sort();
}
function outputHash(files){return sha(files.map(f=>f+'\0'+sha(fs.readFileSync(path.join(dist,f)))).join('\n'));}

const [cmd,live,out]=process.argv.slice(2);
if(cmd==='build'){
  const r=spawnSync('npm',['run','build'],{stdio:'inherit',env:{...process.env,MGI_BUILD_MODE:'review',MGI_SITE_URL:ORIGIN,MGI_ES_RELEASE:'1'}});
  if(r.status)process.exit(r.status);
  const files=esFiles();console.log(JSON.stringify({status:'built',files:files.length,esOutputSha256:outputHash(files)}));
}else if(cmd==='hash'){
  const files=esFiles();console.log(JSON.stringify({files:files.length,esOutputSha256:outputHash(files)}));
}else if(cmd==='assemble'){
  if(!live||!out)throw Error('usage: assemble <live-artifact-dir> <out-dir>');
  const auth=JSON.parse(fs.readFileSync('src/data/es-release.json','utf8'));
  const files=esFiles();const hash=outputHash(files);
  if(auth.authorizedBy!=='Reu'||!auth.authorizedAt||!auth.evidence)throw Error('Spanish release not authorized');
  if(auth.esOutputSha256!==hash)throw Error('Spanish output changed since authorization: '+hash);
  if(fs.existsSync(out))throw Error('Output exists: '+out);
  fs.cpSync(live,out,{recursive:true});
  const routes=JSON.parse(fs.readFileSync(path.join(out,'_routes.json'),'utf8'));
  if(routes.exclude.some(x=>x==='/es'||x.startsWith('/es/')||x==='/*'))throw Error('Worker would skip /es/: tracking would be lost');
  const before=Object.fromEntries(walk(live).map(f=>[f,sha(fs.readFileSync(path.join(live,f)))]));
  const added=[],shared=[],replaced=[];
  for(const f of files){const dest=path.join(out,f);
    if(fs.existsSync(dest)){if(!fs.readFileSync(dest).equals(fs.readFileSync(path.join(dist,f)))){
      // A later Spanish release may update Spanish pages; anything outside /es/ must stay byte-identical.
      if(!f.startsWith('es/'))throw Error('Would overwrite live file '+f);
      fs.copyFileSync(path.join(dist,f),dest);replaced.push(f);continue;}
      shared.push(f);continue;}
    fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(dist,f),dest);added.push(f);}
  // Every static file a Spanish page points at (images, fonts) must already be live.
  for(const f of files.filter(f=>f.endsWith('.html')))for(const m of fs.readFileSync(path.join(dist,f),'utf8').matchAll(/(?<![\w.:\/-])\/assets\/[\w.\/-]+\.\w+/g))if(!fs.existsSync(path.join(out,m[0])))throw Error('Spanish page needs a file that is not live: '+m[0]+' ('+f+')');
  // Every English page a Spanish page names (hreflang, language switch, '(en inglés)' links) must be live.
  const missingEn=new Set();
  for(const f of files.filter(f=>f.endsWith('.html')))for(const m of fs.readFileSync(path.join(dist,f),'utf8').matchAll(/href="(?:https:\/\/mgiheatingandair\.com)?(\/(?!es\/|_astro\/|assets\/)[^"#?]*\/)(?:[#?][^"]*)?"/g))if(!fs.existsSync(path.join(out,m[1],'index.html')))missingEn.add(m[1]+' <- '+f);
  if(missingEn.size)throw Error('Spanish pages link to English pages that are not live:\n'+[...missingEn].slice(0,40).join('\n'));
  for(const [f,h] of Object.entries(before))if(!replaced.includes(f)&&sha(fs.readFileSync(path.join(out,f)))!==h)throw Error('Live file changed '+f);
  const verify={at:new Date().toISOString(),esOutputSha256:hash,authorization:auth,liveFiles:Object.keys(before).length,added:added.length,alreadyLiveIdentical:shared.length,addedFiles:added,spanishFilesUpdated:replaced,existingFilesChanged:0};
  fs.writeFileSync(path.join(path.dirname(path.resolve(out)),'es-verify.json'),JSON.stringify(verify,null,2));
  console.log(JSON.stringify({status:'assembled',added:added.length,shared:shared.length,spanishFilesUpdated:replaced,nonSpanishFilesChanged:0,esOutputSha256:hash}));
}else{console.log('usage: build | hash | assemble <live> <out>');process.exit(1);}
