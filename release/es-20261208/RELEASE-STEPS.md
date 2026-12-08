# MGI Spanish site release, Dec 8 2026

**What ships:** 741 Spanish pages under /es/ plus /es/sitemap.xml (747 files with CSS/JS). No live English file changes; the assemble step refuses if one would.

**Verified build:** `esOutputSha256 = bf91f432cb534027adbe1a539343faf59599d9d02f454330a75ddc68b896c171`
Package: `mgi-es-output-bf91f432.tgz` (this folder). Re-hashed after packing: same value.
Source: branch `claude/project-thread-xdxaos`, commit 382812a.

## Checks passed on this exact build
- All 741 pages: GTM-5NWW55ZN and call measurement present, no scheduler widget, (970) 287-1673, "Atención en español en horario de oficina."
- Canonical and hreflang (es, en, x-default) on every page, production origin, no review banner. Indexable except 404 and request-received (noindex, like English).
- Zero broken internal links. Zero em or en dashes. No "horno", no APR, 0%, month count or Wells Fargo plan number.
- Every offer and price matches live English /specials/ (checked Dec 8): $99 tune-up, $150 humidifier, through Dec 30; $3,033 rebate example; VIP $225/$20 + $89, ductless $12; $69 diagnostic; referral $200/$300.
- Review team: 6 reviewers on 300 answers, plus main/legal, blog, and town-service reviewers today.

## Steps (on your Mac, you run them)
1. In the mgi-site repo checkout: `git fetch origin claude/project-thread-xdxaos && git checkout claude/project-thread-xdxaos`
2. Put the verified output in place: `rm -rf dist-review && mkdir dist-review && tar -xzf <this folder>/mgi-es-output-bf91f432.tgz -C dist-review`
3. Confirm: `node scripts/es-release.mjs hash` must print `bf91f432...c171`.
4. Authorization: I commit `src/data/es-release.json` with your go message as evidence once you say go (or fill it yourself: authorizedBy "Reu", authorizedAt, evidence, esOutputSha256 above). `git pull` after I push it.
5. Assemble against the live baseline: `node scripts/es-release.mjs assemble "<Dropbox>/_scratch/specials-tracking-20261201/artifact" "<Dropbox>/_scratch/es-release-20261208/artifact"`
   If you have published anything since Dec 1, use that newer artifact as the baseline instead.
   It refuses if any live file would change, if /es/ is excluded from the Worker, or if a Spanish page links to an English page that is not live.
6. Publish `_scratch/es-release-20261208/artifact` to Cloudflare Pages project `mgi-heating-and-air` (production) the same way you published Dec 1.

## After publish (I can verify once it is live)
- /es/ and /es/servicios/reparacion-de-calefaccion/ return 200.
- After consent: GTM loads, the DNI number swaps, mgi_click is set from a ?gclid= URL.
- Submit https://mgiheatingandair.com/es/sitemap.xml in Search Console.

## Rollback
Redeploy the previous production deployment in Cloudflare Pages (the Dec 1 deployment). Only /es/ files were added.
