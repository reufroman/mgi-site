// Spanish homeowner answers (/es/respuestas/...). Source: content/es/answers/<sourceId>.md,
// one translation per English answer. Each file records the English sourceHash it was
// translated from; if the English answer changes, this script fails until the Spanish is
// updated (same lockstep rule as the other Spanish pages).
//   node scripts/es-answers.mjs   -> src/data/es-answer-pages.json
import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const {libraryAnswers,renderAnswerMarkdown}=await import(path.join(root,'src/data/answer-library.mjs'));
const dir=path.join(root,'content/es/answers');
const categoryEs={'Furnace safety':'Seguridad del calentón','Heating':'Calefacción','Air conditioning':'Aire acondicionado','Heat pumps':'Bombas de calor','Mini splits':'Minisplits','Water heaters':'Calentadores de agua','Heat-pump water heaters':'Calentadores de agua con bomba de calor','Indoor air quality':'Calidad del aire interior'};
const slugFrom=t=>{const w=t.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().split(' ');let s='';for(const x of w){if((s+'-'+x).length>70)break;s=s?s+'-'+x:x;}const stop=/-(de|del|la|el|los|las|y|o|en|a|al|con|para|por|un|una|su|sus|que|se|si|es|lo|le|mi|me)$/;while(stop.test(s))s=s.replace(stop,'');return s;};
const plain=v=>v.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replaceAll('**','').replace(/\s+/g,' ').trim();
const out=[],missing=[],stale=[],errors=[];
for(const a of libraryAnswers){
 const f=path.join(dir,a.sourceId+'.md');
 if(!fs.existsSync(f)){missing.push(a.sourceId);continue;}
 const text=fs.readFileSync(f,'utf8');
 const m=text.match(/^---\n([\s\S]*?)\n---\n+# (.+)\n\n([\s\S]+)$/);
 if(!m){errors.push(`${a.sourceId}: bad format`);continue;}
 const fm=Object.fromEntries(m[1].split('\n').map(l=>{const i=l.indexOf(':');return [l.slice(0,i).trim(),l.slice(i+1).trim()];}));
 if(fm.sourceHash!==a.sourceHash){stale.push(a.sourceId);continue;}
 for(const k of ['ctaHeading','ctaBody','ctaLabel'])if(!fm[k])errors.push(`${a.sourceId}: missing ${k}`);
 const body=m[3].trim();const title=m[2].trim();
 // The slug always comes from the Spanish title, so a retitled answer gets a matching address.
 fm.esSlug=slugFrom(title);
 if(/[–—]/.test(title+body))errors.push(`${a.sourceId}: dash`);
 if(/\bhorno\b|puesta a punto|\bductless\b|\butilidad(es)?\b/i.test(title+body))errors.push(`${a.sourceId}: banned term`);
 const opening=plain(body.split(/\n\n+/)[0]);
 const desc=opening.length>155?opening.slice(0,152).replace(/\s+\S*$/,'')+'…':opening;
 out.push({kind:'answer',pageId:a.pageId,sourceId:a.sourceId,sourceHash:a.sourceHash,enRoute:a.route,esRoute:`/es/respuestas/${fm.esSlug}/`,schema:'Article',
  metaTitle:title,metaDescription:desc,title,eyebrow:categoryEs[a.presentation.category]||fm.category,summary:desc,topicId:a.topicId,
  category:categoryEs[a.presentation.category]||fm.category,urgent:!!a.presentation.urgent,
  bodyHtml:renderAnswerMarkdown(body),minutes:Math.max(1,Math.ceil(body.split(/\s+/).length/220)),
  cta:{heading:fm.ctaHeading,body:fm.ctaBody,label:fm.ctaLabel,note:fm.ctaNote||'',pageId:a.presentation.cta.pageId},
  related:a.presentation.related,sections:[],faqs:[]});
}
const seen=new Map();for(const p of out){const n=(seen.get(p.esRoute)||0)+1;seen.set(p.esRoute,n);if(n>1)p.esRoute=p.esRoute.replace(/\/$/,`-${n}/`);}
if(errors.length)throw Error(errors.join('\n'));
if(stale.length)throw Error(`English changed since translation (update Spanish): ${stale.join(', ')}`);
fs.writeFileSync(path.join(root,'src/data/es-answer-pages.json'),JSON.stringify(out)+'\n');
console.log(`Wrote ${out.length} Spanish answers`+(missing.length?`; not yet translated: ${missing.length}`:''));
if(missing.length&&process.argv.includes('--require-all'))process.exit(1);
