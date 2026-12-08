// Spanish sitemap. A new file under /es/ so the Spanish-only release never edits the live
// /sitemap.xml. Submit https://mgiheatingandair.com/es/sitemap.xml in Search Console.
import {esPages,nonIndexEs} from '../../data/es.mjs';
export function GET({site}){
  const urls=esPages.filter(p=>!nonIndexEs.has(p.pageId)).map(p=>{const es=new URL(p.esRoute,site).href,en=new URL(p.enRoute,site).href;
    return `<url><loc>${es}</loc><xhtml:link rel="alternate" hreflang="es" href="${es}"/><xhtml:link rel="alternate" hreflang="en" href="${en}"/></url>`;});
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls.join('')}</urlset>\n`,{headers:{'Content-Type':'application/xml'}});
}
