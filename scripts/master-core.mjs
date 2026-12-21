// Pure core of the master build (used by scripts/build-master.mjs; vendored unchanged by the evidence editor for refresh previews).
import crypto from "node:crypto";

export const MAP = "data/source/evidence-map/index.html";
export const IMG_DIR = "data/source/evidence-map/src/images";
export const PORTFOPROD = "data/source/portfoprod-content.json";
export const PORTFOPROD_IMG_DIR = "data/source/portfoprod-images";
export const RESUME = "public/resume.html";
/** Live URL of the supplied resume; its capture (if any) is registered in the images manifest under this URL. */
export const RESUME_URL = "https://portforag-test.vercel.app/resume.html";
export const OUT = "data/master.json";
/** Fields a verified manual correction may set (record.manual); everything else is source-derived. */
export { MANUAL_FIELDS } from "./master-validate.mjs";
import { MANUAL_FIELDS } from "./master-validate.mjs";
export const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

/**
 * Pure master build. Inputs are file contents; imageInfo(file) returns {sha256,width,height} for a capture present
 * in the repo, or null. captures: the images manifest entries (src/images/manifest.json); only the resume capture
 * (url === RESUME_URL) is read from it. portfoprod: optional extracted portfoprod-content.json object.
 * routerRewrites: optional rewrites array from data/appproto-vercel.json to resolve uxapex.com/<path> embeds.
 * Returns { doc, usedImages } — the caller writes data/master.json and copies used images.
 */
export function buildMaster({ mapHtml, resumeHtml, runtimeProjects, recentItems, prev, imageInfo, captures = [], portfoprod = null, routerRewrites = [] }) {
// ---------- evidence map ----------
const block = mapHtml.match(/<script type="application\/json" id="evidence-data">([\s\S]*?)<\/script>/);
if (!block) throw new Error("evidence-data block not found in " + MAP);
const ev = JSON.parse(block[1].replace(/<\\\//g, "</"));
const thumbs = ev.thumbnails.entries;
const MAP_CHECKED = ev.source?.checked || null;

// ---------- resume (text only; styling and markup excluded) ----------
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));
const text = (h) => decode(h.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").replace(/\s+([.,;:)])/g, "$1").replace(/\(\s+/g, "(").trim();
const body = resumeHtml.slice(resumeHtml.indexOf("<body"));
const first = (re, s = body) => { const m = s.match(re); return m ? text(m[1]) : null; };
const name = first(/<h1>([\s\S]*?)<\/h1>/);
const titleLine = first(/class="title-line">([\s\S]*?)<\/div>/);
const sections = [...body.matchAll(/<div class="section">([\s\S]*?)(?=<div class="section">|<\/div>\s*<\/body>)/g)].map((m) => m[1]);
const sec = (t) => sections.find((s) => new RegExp(`section-title">${t}<`).test(s)) || "";
const summaryText = first(/<p class="summary-text">([\s\S]*?)<\/p>/);
const roles = [...sec("Experience").matchAll(/<div class="job">([\s\S]*?)<\/ul>/g)].map(([, j]) => ({
  title: first(/class="job-title">([\s\S]*?)<\/span>/, j),
  company: first(/class="job-company"[^>]*>([\s\S]*?)<\/(?:a|span)>/, j),
  company_url: (j.match(/class="job-company" href="([^"]+)"/) || [])[1] || null,
  dates: first(/class="job-meta">([\s\S]*?)<\/div>/, j),
  bullets: [...j.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1])),
}));
const skillParas = [...sec("Skills").matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => text(m[1]));
const resumeSkills = skillParas.flatMap((p) => p.replace(/\.$/, "").split(/,\s*(?:and\s+)?/)).map((s) => s.trim()).filter(Boolean);
const education = text(sec("Education").replace(/<h2[\s\S]*?<\/h2>/, ""));
const contactLinks = [...body.matchAll(/<a href="(https:[^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].filter((m) => !/job-company/.test(m[0])).map((m) => ({ url: m[1], label: text(m[2]) }));
if (!summaryText || roles.length < 1 || !resumeSkills.length) throw new Error("resume.html structure not recognised");

// ---------- previous master (preserve toggles + manual corrections) ----------
const prevById = new Map((prev?.records || []).map((r) => [r.id, r]));

// ---------- helpers ----------
const DATE_RE = /((?:\d{2}\/)?(?:19|20)\d{2}\s*[–-]\s*(?:(?:\d{2}\/)?(?:19|20)\d{2}|Present))/;
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const normUrl = (u) => String(u || "").trim().replace(/^http:\/\//i, "https://").replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
const usedImages = new Set();
function imageFor(entryUrl, th) {
  const file = th.final.split("/").pop();
  const info = imageInfo(file);
  if (!info) return null;
  if (th.width && (info.width !== th.width || info.height !== th.height)) throw new Error(`size mismatch ${file}`);
  usedImages.add(file);
  return { src: `/evidence/${file}`, file, source_path: `src/images/${file}`, sha256: info.sha256, alt: th.alt, width: info.width, height: info.height, captured_url: entryUrl, status: th.status, captured: th.updated || null };
}

// ---------- repository records ----------
const records = [];
for (const r of ev.rows) {
  const links = r.links.map((l) => ({ url: `https://${l.u}`, status: l.s, title: l.t || null, vercel_project: l.p || null, ...(l.nt ? { note: l.nt } : {}), ...(l.sh ? { client_rendered: true } : {}) }));
  const live = links.find((l) => l.status === "live") || null;
  const caps = Object.entries(thumbs).filter(([, t]) => t.repo === r.n && t.status === "captured" && t.final).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
  const images = caps.map(([u, t]) => imageFor(u, t)).filter(Boolean);
  const missingFiles = caps.filter(([, t]) => !usedImages.has(t.final.split("/").pop())).map(([, t]) => t.final.split("/").pop());
  const primary = (live && images.find((i) => i.captured_url === live.url || thumbs[i.captured_url]?.aliases?.includes(live.url))) || images[0] || null;
  const dateSrc = ["exp", "position_basis"].map((f) => [f, f === "exp" ? r.exp : r.employer?.position_basis]).find(([, v]) => v && DATE_RE.test(v));
  const flags = [];
  if (!r.purpose) flags.push("missing: purpose");
  if (!r.skills?.length) flags.push(`missing: skills${r.skills_note ? ` (${r.skills_note})` : ""}`);
  if (!live) flags.push("missing: live deployment URL");
  if (!primary) flags.push("missing: captured image");
  for (const f of missingFiles) flags.push(`missing: captured image file ${f} not in repository`);
  if (r.employer?.status !== "named") flags.push(`missing: named employer (status ${r.employer?.status || "none"})`);
  if (!dateSrc) flags.push("missing: dates");
  if (r.employer?.status === "named") {
    const roleAt = roles.filter((x) => norm(x.company).includes(norm(r.employer.employer).slice(0, 8)) || norm(r.employer.employer).includes(norm(x.company).slice(0, 8)));
    if (!roleAt.length) flags.push(`conflict-check: employer "${r.employer.employer}" is not a role in the supplied resume`);
    else if (r.employer.position && !roleAt.some((x) => norm(x.title) === norm(r.employer.position))) flags.push(`conflict: evidence position "${r.employer.position}" differs from supplied resume title "${roleAt.map((x) => x.title).join(" / ")}" at ${roleAt[0].company}`);
  }
  records.push({
    id: r.id,
    kind: "repository",
    indexable: true,
    recommendation: r.rec || null,
    title: live?.title || r.n,
    title_source: live?.title ? "evidence-map links[].t (live page title)" : "evidence-map n (repository name)",
    description: r.purpose || null,
    purpose: r.purpose || null,
    functional_keywords: r.functional_keywords || [],
    functional_keywords_note: r.functional_keywords_note || "",
    keywords: r.kw || [],
    skills: r.skills || [],
    skills_note: r.skills_note || "",
    contribution_note: r.contribution_note || "",
    employer: r.employer || null,
    experience_evidence: r.exp || "",
    dates: dateSrc ? { display: dateSrc[1].match(DATE_RE)[1].replace(/\s*[–-]\s*/, " – "), source_field: dateSrc[0] === "exp" ? "exp" : "employer.position_basis" } : null,
    resume_sections: r.sec || [],
    summary_use: r.sum || "",
    family: r.fam || null,
    why: r.why || "",
    confidence: r.conf || null,
    note: r.note || "",
    repository: { owner: "tangiblethinking", name: r.n, url: `https://github.com/tangiblethinking/${r.n}`, private: !!r.priv, fork: !!r.fork, language: r.lang || null, default_branch: r.br || null },
    deployment: { status: r.dstat || null, live_url: live?.url || null, links, vercel_projects: r.projs || [], router_path: r.router || null, old_homepage: r.hist || null },
    supporting_evidence: r.ev || [],
    image: primary,
    images,
    sources: [{ type: "evidence-map", path: MAP, row_id: r.id, map_generated: ev.generated, map_checked: MAP_CHECKED }],
    last_checked: MAP_CHECKED,
    flags,
    manual: {},
  });
}

// ---------- portfoprod content enrichment + child records ----------
if (portfoprod && Array.isArray(portfoprod.cards)) {
  const byNamePre = new Map(records.filter((r) => r.repository).map((r) => [r.repository.name.toLowerCase(), r]));
  const recByUrl = new Map();
  for (const r of records) {
    if (r.deployment.live_url) recByUrl.set(normUrl(r.deployment.live_url), r);
    for (const l of r.deployment.links) recByUrl.set(normUrl(l.url), r);
  }
  for (const [u, t] of Object.entries(thumbs)) {
    const rec = byNamePre.get(String(t.repo || "").toLowerCase());
    if (!rec) continue;
    if (!recByUrl.has(normUrl(u))) recByUrl.set(normUrl(u), rec);
    for (const a of t.aliases || []) if (!recByUrl.has(normUrl(a))) recByUrl.set(normUrl(a), rec);
  }
  const rewriteDest = new Map();
  for (const rw of routerRewrites || []) {
    const src = String(rw.source || "").replace(/\/+$/, "");
    if (!src || /[:*()]/.test(src) || !/^https?:\/\//i.test(rw.destination || "")) continue;
    rewriteDest.set(src.toLowerCase(), normUrl(rw.destination));
  }
  const matchEmbedRecord = (url) => {
    const u = normUrl(url);
    if (recByUrl.has(u)) return recByUrl.get(u);
    const m = u.match(/^https:\/\/(?:www\.)?uxapex\.com(\/[^/?#]+)$/);
    if (m && rewriteDest.has(m[1])) return recByUrl.get(rewriteDest.get(m[1])) || null;
    return null;
  };

  if (portfoprod.site) {
    records.push({
      id: "portfoprod.site",
      kind: "portfolio-site",
      parent_id: "portfoprod",
      indexable: true,
      recommendation: "Supporting",
      title: "Portfolio Site Copy (About, Philosophy, Talents & My Vibe)",
      title_source: "portfoprod site sections",
      description: portfoprod.site.profile?.summary || null,
      purpose: portfoprod.site.profile?.lede || null,
      functional_keywords: [],
      functional_keywords_note: "",
      keywords: ["About", "Philosophy", "Career Timeline", "Talents", "Insatiable Curiosity", "Structural Sensibility", "My Vibe", "Lead", "Build", "Ship"],
      skills: [],
      skills_note: "",
      contribution_note: "",
      employer: null,
      experience_evidence: "",
      dates: null,
      resume_sections: ["Summary", "Experience"],
      summary_use: "",
      family: "Portfolio site copy",
      why: "Site copy from uxapex.com/portfolio (About, Philosophy, Timeline, Talents / Insatiable Curiosity, My Vibe, Metrics) for RAG retrieval only (no standalone card).",
      confidence: "high",
      note: "",
      repository: null,
      deployment: { status: null, live_url: null, links: [], vercel_projects: [], router_path: null, old_homepage: null },
      supporting_evidence: ["src/data/profile.ts", "src/data/interests.ts", "src/routes/index.tsx", "src/routes/about.tsx", "src/routes/interests.tsx"],
      image: null,
      images: [],
      portfolio_site: portfoprod.site,
      sources: [{ type: "portfoprod", path: PORTFOPROD, commit_sha: portfoprod.source?.commit_sha || null, slug: "site" }],
      last_checked: MAP_CHECKED,
      flags: [],
      manual: {},
    });
  }

  for (const card of portfoprod.cards) {
    const matched = [];
    for (const emb of card.embeds || []) {
      const rec = matchEmbedRecord(emb.url);
      if (rec && !matched.some((x) => x.id === rec.id)) matched.push(rec);
    }
    if (matched.length) {
      const cardMeta = {
        slug: card.slug,
        index: card.index,
        title: card.title,
        subtitle: card.subtitle,
        company: card.company,
        year: card.year,
        kind: card.kind,
        outcome: card.outcome,
        tags: card.tags || [],
        portfolio_url: card.portfolio_url,
        embeds: (card.embeds || []).map((e) => ({ label: e.label, url: e.url, kind: e.kind })),
      };
      for (const rec of matched) {
        if (!rec.portfolio_cards) rec.portfolio_cards = [];
        rec.portfolio_cards.push(cardMeta);
      }
      continue;
    }

    // Portfolio-only card with no matching repo record -> child record under portfoprod
    // portfoprod src/data/work.ts records company only (no per-project title)
    let cardImage = null;
    if (card.cover_image?.file) {
      const info = imageInfo(card.cover_image.file);
      if (info) {
        usedImages.add(card.cover_image.file);
        cardImage = {
          src: `/evidence/${card.cover_image.file}`,
          file: card.cover_image.file,
          source_path: `portfoprod-images/${card.cover_image.file}`,
          sha256: info.sha256,
          alt: card.cover_image.alt || card.title,
          width: info.width,
          height: info.height,
          captured_url: card.portfolio_url,
          status: "captured",
          captured: null,
        };
      }
    }
    const kwSet = new Set([
      ...(card.tags || []),
      card.subtitle,
      card.kind === "methodology" ? "Methodology" : "Case study",
      ...(card.image_text?.keywords || []),
    ].filter(Boolean));
    const embedLinks = [
      { url: card.portfolio_url, status: "live", title: card.title, vercel_project: "portfoprod" },
      ...(card.embeds || [])
        .filter((e) => /^https?:\/\//i.test(e.url))
        .map((e) => ({ url: e.url, status: e.kind, title: e.label, vercel_project: null })),
    ];
    records.push({
      id: `portfoprod.${card.slug}`,
      kind: "portfolio",
      parent_id: "portfoprod",
      indexable: true,
      recommendation: "Core",
      title: card.title,
      title_source: "portfoprod src/data/work.ts",
      description: card.outcome,
      purpose: card.outcome,
      functional_keywords: (card.tags || []).map((t) => ({ term: t, basis: "portfoprod" })),
      functional_keywords_note: "",
      keywords: [...kwSet],
      skills: [...(card.tags || [])],
      skills_note: "",
      contribution_note: "",
      employer: {
        status: "named",
        employer: card.company,
        position: null,
        position_basis: "portfoprod src/data/work.ts lists company only",
        evidence: `portfoprod work card ${card.index} (${card.slug})`,
        sources: ["portfoprod src/data/work.ts"],
        refs: [],
      },
      experience_evidence: `${card.company} (${card.year}): ${card.subtitle}. ${card.outcome}`,
      dates: card.year ? { display: card.year, source_field: "portfoprod.work.year" } : null,
      resume_sections: ["Experience"],
      summary_use: "",
      family: card.kind === "methodology" ? "Methodology" : "Case studies",
      why: `Portfolio ${card.kind} (${card.index}): ${card.subtitle}.`,
      confidence: "high",
      note: card.image_text?.text || "",
      repository: null,
      deployment: {
        status: "Live",
        live_url: card.portfolio_url,
        links: embedLinks,
        vercel_projects: [{ p: "portfoprod", st: "READY" }],
        router_path: `/portfolio/work/${card.slug}`,
        old_homepage: null,
      },
      supporting_evidence: ["src/data/work.ts", ...(card.image_text?.source_file ? [card.image_text.source_file] : [])],
      image: cardImage,
      images: cardImage ? [cardImage] : [],
      sources: [{ type: "portfoprod", path: PORTFOPROD, commit_sha: portfoprod.source?.commit_sha || null, slug: card.slug }],
      last_checked: MAP_CHECKED,
      flags: [],
      manual: {},
    });
  }
}

// ---------- resume record ----------
// Resume image: a capture of the rendered resume page, registered in the images manifest (not part of the evidence map).
const resumeCap = captures.find((c) => c.url === RESUME_URL) || null;
let resumeImage = null;
if (resumeCap) {
  const file = String(resumeCap.file).split("/").pop();
  const info = imageInfo(file);
  if (!info) throw new Error(`resume capture ${file} not in repository`);
  if (info.width !== resumeCap.width || info.height !== resumeCap.height) throw new Error(`size mismatch ${file}`);
  usedImages.add(file);
  resumeImage = { src: `/evidence/${file}`, file, source_path: `src/images/${file}`, sha256: info.sha256, alt: resumeCap.alt, width: info.width, height: info.height, captured_url: RESUME_URL, status: "captured", captured: resumeCap.captured_at || null };
}
const resumeText = [
  [name, titleLine].filter(Boolean).join(" — "),
  `Summary: ${summaryText}`,
  ...roles.map((x) => `${x.title}, ${x.company} (${x.dates}). ${x.bullets.join(" ")}`),
  `Skills: ${skillParas.join(" ")}`,
  `Education: ${education}`,
].join("\n");
records.push({
  id: "resume",
  kind: "resume",
  indexable: true,
  recommendation: null,
  title: "Resume",
  title_source: "fixed record title",
  description: summaryText,
  purpose: summaryText,
  functional_keywords: [],
  functional_keywords_note: "",
  keywords: [],
  skills: resumeSkills,
  skills_note: "",
  contribution_note: "",
  employer: { status: "resume", employer: null, position: titleLine, position_basis: "Supplied resume header title line", evidence: "", sources: ["Supplied resume (public/resume.html)"], refs: [] },
  experience_evidence: "",
  dates: null,
  resume_sections: ["Summary", "Experience", "Skills", "Education"],
  summary_use: "",
  family: "Resume",
  why: "",
  confidence: null,
  note: "",
  repository: null,
  deployment: { status: null, live_url: null, links: [], vercel_projects: [], router_path: null, old_homepage: null },
  supporting_evidence: [RESUME],
  image: resumeImage,
  images: resumeImage ? [resumeImage] : [],
  resume: { name, title_line: titleLine, summary: summaryText, roles, skills_paragraphs: skillParas, education, links: contactLinks, html: "/resume.html", text: resumeText },
  sources: [{ type: "resume-html", path: RESUME, sha256: sha(resumeHtml) }],
  last_checked: null,
  flags: [...(resumeImage ? [] : ["missing: captured image (no resume image source exists)"]), "missing: dates (resume spans several roles)"],
  manual: {},
});

// ---------- preserve toggles + verified corrections ----------
// manual[k] overrides the regenerated source value; source_values[k] keeps that source value so a correction can be
// reverted and reviewed against the source.
const carried = [];
for (const rec of records) {
  rec.source_values = {};
  const old = prevById.get(rec.id);
  if (!old) continue;
  if (typeof old.indexable === "boolean") rec.indexable = old.indexable;
  for (const [k, v] of Object.entries(old.manual || {})) {
    if (!MANUAL_FIELDS.includes(k)) continue;
    rec.source_values[k] = rec[k];
    rec[k] = v;
    rec.manual[k] = v;
  }
  if (old.indexable === false || Object.keys(rec.manual).length) carried.push(rec.id);
}
const removed = [...prevById.keys()].filter((id) => !records.some((r) => r.id === id));

// ---------- aliases + accounting for existing runtime data ----------
const byName = new Map(records.filter((r) => r.repository).map((r) => [r.repository.name.toLowerCase(), r.id]));
const byUrl = new Map();
for (const r of records) for (const l of r.deployment.links) byUrl.set(l.url.replace(/\/$/, ""), r.id);
for (const [u, t] of Object.entries(thumbs)) { const id = byName.get(String(t.repo || "").toLowerCase()); if (id) { byUrl.set(u.replace(/\/$/, ""), byUrl.get(u.replace(/\/$/, "")) || id); for (const a of t.aliases || []) if (!byUrl.has(a.replace(/\/$/, ""))) byUrl.set(a.replace(/\/$/, ""), id); } }
const aliases = { runtime_ids: {}, urls: Object.fromEntries([...byUrl].sort()) };
const unaccounted = [];
for (const p of runtimeProjects) {
  if (p.id === "resume") { aliases.runtime_ids.resume = "resume"; continue; }
  const [owner, repo] = String(p.repo || "").split("/");
  const id = owner === "tangiblethinking" ? byName.get(repo.toLowerCase()) : null;
  if (id) aliases.runtime_ids[p.id] = id;
  else unaccounted.push({ source: "projects.json", runtime_id: p.id, repo: p.repo || null, reason: owner && owner !== "tangiblethinking" ? `repository owner ${owner} is outside the evidence map (tangiblethinking only); not in the master, so not searchable and not shown as a card` : "no evidence-map record; not searchable and not shown as a card" });
}
// Recent Work URL -> record: exact evidence-map link or capture URL only, or an explicit named link set in
// data/recent-work.json (item.link = { record_id, image, basis }); the linked image must be one of that record's own
// captures. Anything else is reported as unsupported.
const recent = recentItems.map((it) => {
  if (it.link) {
    const rec = records.find((r) => r.id === it.link.record_id);
    if (!rec) throw new Error(`recent ${it.id}: explicit link to unknown record ${it.link.record_id}`);
    if (it.link.image && !rec.images.some((im) => im.file === it.link.image)) throw new Error(`recent ${it.id}: image ${it.link.image} is not a capture of ${rec.id}`);
    aliases.runtime_ids[`recent-${it.id}`] = rec.id;
    return { recent_id: it.id, url: it.url, record_id: rec.id, match: "explicit link", ...(it.link.image ? { image: it.link.image } : {}), basis: it.link.basis || null };
  }
  const id = byUrl.get(it.url.replace(/\/$/, "")) || null;
  const basis = id ? "exact URL" : null;
  if (id) aliases.runtime_ids[`recent-${it.id}`] = id;
  else unaccounted.push({ source: "data/recent-work.json", runtime_id: `recent-${it.id}`, url: it.url, reason: "unsupported alias: Recent Work URL is not an exact evidence-map link or capture URL; listed from data/recent-work.json only, not searchable, no evidence facts" });
  return { recent_id: it.id, url: it.url, record_id: id, match: basis };
});

records.sort((a, b) => (a.kind === "resume" ? -1 : b.kind === "resume" ? 1 : a.id.localeCompare(b.id)));
const byIdFinal = new Map(records.map((r) => [r.id, r]));
const effectiveIndexable = (r) => r.indexable && (!r.parent_id || (byIdFinal.get(r.parent_id)?.indexable ?? false));
const doc = {
  format: "portfolio-master",
  format_version: "1.0.0",
  note: "Canonical master collection. Retrieval chunks and card data are derived from this file at runtime (lib/master.ts). Edit `indexable` and `manual` (verified corrections); other fields are regenerated from sources by `npm run build:master`.",
  fallback_company: "consultant/Gig",
  sources: {
    evidence_map: { path: MAP, sha256: sha(mapHtml), format_version: ev.format_version, generated: ev.generated, checked: MAP_CHECKED, rows: ev.rows.length, images_dir: IMG_DIR },
    resume: { path: RESUME, sha256: sha(resumeHtml) },
    ...(portfoprod ? { portfoprod: { path: PORTFOPROD, sha256: sha(JSON.stringify(portfoprod)), commit_sha: portfoprod.source?.commit_sha || null, cards: portfoprod.cards.length } } : {}),
  },
  counts: {
    records: records.length,
    repository: records.filter((r) => r.kind === "repository").length,
    portfolio: records.filter((r) => r.kind === "portfolio").length,
    resume: 1,
    images: usedImages.size,
    indexable: records.filter(effectiveIndexable).length,
  },
  refresh: { carried_over: [...carried].sort(), removed_since_last_build: removed },
  aliases,
  recent_work: recent,
  unaccounted,
  records,
};
return { doc, usedImages: [...usedImages].sort() };
}
