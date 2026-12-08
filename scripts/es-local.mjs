// Spanish town-service pages (/es/hvac-local/...). English builds these 357 pages from the
// general service page plus town lines (src/data/local-service-family-rollout.mjs). Spanish
// does the same: each page is the approved Spanish service page plus the Spanish of those
// town lines and the checked town fact (content/es/local/towns.json). Run after es-import:
//   node scripts/es-local.mjs   -> src/data/es-local-pages.json
import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const data=f=>path.join(root,'src/data',f);
const {contextFor,contentFor,byId}=await import(data('catalog.mjs'));
const routes=JSON.parse(fs.readFileSync(data('routes.json'),'utf8'));
const facts=new Map(JSON.parse(fs.readFileSync(data('local-service-town-facts.json'),'utf8')).map(f=>[f.town,f]));
const towns=JSON.parse(fs.readFileSync(path.join(root,'content/es/local/towns.json'),'utf8'));
const esRaw=JSON.parse(fs.readFileSync(data('es-pages.json'),'utf8'));
const esById=Object.fromEntries(esRaw.map(p=>[p.pageId,p]));
// English section headings per Spanish page, read from the side-by-side tables.
const sbs=path.join(root,'content/es/side-by-side');
const enHeadings={};
for(const f of fs.readdirSync(sbs).filter(f=>f.endsWith('.md'))){
 const t=fs.readFileSync(path.join(sbs,f),'utf8');const id=(t.match(/Page ID: `([^`]+)`/)||[])[1];if(!id)continue;
 const h=[];for(const m of t.matchAll(/^\| Section (\d+) heading \| ([^|]*) \|/gm))h[Number(m[1])-1]=m[2].trim();enHeadings[id]=h;
}
const subjectEs={'ST-059':'reparación de calentón','ST-060':'reemplazo de calentón','ST-063':'mantenimiento de calentón','ST-061':'reparación de aire acondicionado','ST-062':'reemplazo de aire acondicionado','ST-064':'mantenimiento de aire acondicionado','ST-065':'reparación de bomba de calor','ST-066':'instalación o reemplazo de bomba de calor','ST-067':'mantenimiento de bomba de calor','ST-068':'reparación de calentador de agua','ST-069':'instalación o reemplazo de calentador de agua','ST-070':'mantenimiento de calentador de agua','ST-071':'reparación de calentador de agua con bomba de calor','ST-072':'instalación o reemplazo de calentador de agua con bomba de calor','ST-073':'mantenimiento de calentador de agua con bomba de calor','ST-074':'reparación de minisplit','ST-075':'instalación o reemplazo de minisplit','ST-076':'mantenimiento de minisplit','ST-077':'evaluación de la calidad del aire interior','ST-078':'sistemas de purificación de aire','ST-079':'ayuda de emergencia de calefacción y aire acondicionado'};
const cap=s=>s[0].toUpperCase()+s.slice(1);
const slug=s=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const lead={maintenance:'Si el mantenimiento muestra que hace falta otro trabajo en el equipo, mantenga ese proyecto y su costo aparte. ',repair:'Si la reparación propuesta implica reemplazar el equipo o cambiar su instalación, revise los requisitos de ese proyecto por separado. ',product:'Si elige un producto que cambia el equipo instalado, confirme los requisitos de ese proyecto por separado. ',assessment:'Si la evaluación lleva a proponer un cambio de equipo, confirme su alcance antes de aprobar un proyecto aparte. ',replacement:''};
const preface={maintenance:'Una visita de mantenimiento no aprueba una reparación ni un cambio de equipo por separado. ',repair:'Estas revisiones aplican a un cambio de equipo propuesto; no significan que toda reparación o visita urgente necesite un permiso. ',product:'Confirme estas revisiones solo si el producto que elige necesita una instalación de equipo por separado. ',assessment:'Una evaluación no aprueba un producto ni una instalación por separado. ',replacement:''};
function headingFor(key,kind,subj,town){
 if(key==='preparationHeading')return kind==='replacement'?`Planee su proyecto de ${subj} en ${town}.`:kind==='maintenance'?`Antes de su visita de ${subj} en ${town}.`:kind==='assessment'?`Empiece su evaluación de la calidad del aire en ${town} con lo que le preocupa.`:kind==='product'?`Qué compartir antes de elegir ${subj} en ${town}.`:`Qué compartir sobre la ${subj} en ${town}.`.replace('la reparación','su reparación');
 if(key==='findingsHeading')return kind==='replacement'?`Compare el proyecto completo de ${subj} en ${town}.`:kind==='maintenance'?`El mantenimiento y el trabajo adicional en su casa en ${town}.`:kind==='assessment'?`Elija el siguiente paso para su casa en ${town} según los resultados.`:kind==='product'?`Entienda los hallazgos antes de elegir ${subj} en ${town}.`:`Entienda el diagnóstico antes de elegir la ${subj} en ${town}.`;
 if(key==='quoteHeading')return `Lo que debe explicar su cotización de ${subj} en ${town}.`;
 if(key==='processHeading')return `${cap(subj)} en ${town}, paso a paso.`;
}
const out=[];const misses=new Set();
for(const route of routes.filter(r=>r.family==='Service-town candidate')){
 const ctx=contextFor(route);const sid=ctx.service.page_id;const town=ctx.area.name.replace(/^HVAC Services in /,'');
 const base=esById[sid],area=esById[ctx.area.page_id],tf=towns[town],fact=facts.get(town);
 if(!base||!area||!tf||!fact)throw Error(`Missing Spanish source for ${route.page_id} (${sid}, ${town})`);
 const general=contentFor(byId(sid));const fam=general?.familyStandard;
 const kind=fam?.kind||'repair';const subj=subjectEs[sid];
 const p=structuredClone(base);
 p.pageId=route.page_id;p.enRoute=route.canonical_route;
 p.esRoute=`/es/hvac-local/${slug(town)}-${base.esRoute.split('/').filter(Boolean).pop()}/`;
 p.local={town,areaPageId:ctx.area.page_id,servicePageId:sid};
 p.eyebrow=`Su casa en ${town}. Su pregunta.`;
 if(sid==='ST-079'){
  p.title=`Ayuda de emergencia de calefacción y aire acondicionado en ${town}. Vuelva a su vida en casa.`;
  p.summary=`¿Se quedó sin calefacción o sin aire acondicionado en su casa en ${town}? Si el equipo falló pero no hay un peligro inmediato, llame a MGI para confirmar que atendemos su dirección, la disponibilidad actual y los cargos de la visita. Una solicitud urgente no confirma que se envíe a un técnico ni la hora de llegada.`;
  // Town headings and first process step, as in the English town page (no immediate-dispatch promise).
  const h079=[[1,`¿Qué dejó de funcionar en su casa en ${town}?`],[2,`Aclare la visita y los cargos en ${town}.`],[4,`¿Llamada de emergencia o servicio regular en ${town}?`],[5,`Su reparación en ${town}, desde la llamada hasta el trabajo terminado.`]];
  for(const [i,h] of h079)if(p.sections[i])p.sections[i].heading=h;
  if(p.sections[5]?.points?.[0])p.sections[5].points[0]={title:'Llame para pedir ayuda urgente.',body:'Díganos su dirección y qué dejó de funcionar. Antes de que cuente con una visita, la oficina revisa si atendemos su dirección, la disponibilidad actual y los cargos de la visita, y le confirma la visita.'};
 }else if(sid==='ST-061'){
  p.title=`Reparación de aire acondicionado en ${town}. Vuelva a su vida en casa.`;
  p.summary=`¿Busca reparación de aire acondicionado en ${town}, CO? MGI Heating and Air le ayuda a encontrar por qué su aire acondicionado dejó de enfriar y qué hay que reparar. Si sopla aire caliente, se forma hielo o gotea agua, pida una revisión. Confirme si podemos atender su dirección y el trabajo que necesita.`;
 }else{
  p.title=`${cap(subj)} en ${town}. Más espacio para la vida en casa.`;
  p.summary=`¿Busca ${subj} en ${town}, CO? ${base.summary} Pregunte si podemos atender su dirección y el trabajo que necesita.`;
  for(const key of ['preparationHeading','findingsHeading','quoteHeading','processHeading']){
   const i=(enHeadings[sid]||[]).findIndex(h=>h===fam?.[key]);
   if(i<0){misses.add(`${sid}:${key}`);continue;}
   p.sections[i].heading=headingFor(key,kind,subj,town);
  }
 }
 const detail=(lead[kind]??lead.repair)+tf.detail;
 p.sections.push({heading:`Un dato útil para su casa en ${town}.`,body:detail,links:[{enRoute:ctx.area.canonical_route,label:`Calefacción y aire acondicionado en ${town}`},...fact.sourceURLs.map(href=>({enRoute:href,label:`Fuente en ${town}: ${new URL(href).hostname.replace(/^www\./,'')}`}))]});
 p.faqs=[...p.faqs,{question:tf.q,answer:(preface[kind]??preface.repair)+tf.detail}];
 p.metaTitle=`${cap(subj)} en ${town}, CO`;
 p.metaDescription=`${cap(subj)} en ${town}, CO: entienda el trabajo y sus próximos pasos. Confirme con MGI el servicio en su dirección, los términos de la visita y la disponibilidad.`;
 out.push(p);
}
if(new Set(out.map(p=>p.esRoute)).size!==out.length)throw Error('Duplicate Spanish local routes');
fs.writeFileSync(data('es-local-pages.json'),JSON.stringify(out,null,1)+'\n');
console.log(`Wrote ${out.length} Spanish town-service pages`+(misses.size?`; headings kept general for ${[...misses].join(', ')}`:''));
