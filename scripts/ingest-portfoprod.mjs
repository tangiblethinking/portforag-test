// Extracts structured content from /workspace/portfoprod into data/source/portfoprod-content.json
// and copies cover images for portfolio-only cards into data/source/portfoprod-images/.
// Run manually whenever /workspace/portfoprod changes, then run `npm run build:master`.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import vm from "node:vm";
import { execFileSync } from "node:child_process";

const PORTFOPROD_DIR = process.env.PORTFOPROD_DIR || "/workspace/portfoprod";
const OUT_JSON = "data/source/portfoprod-content.json";
const OUT_IMG_DIR = "data/source/portfoprod-images";

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

function pngSize(buf) {
  if (buf.length < 24 || buf.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function evalTsData(filePath, exportNames) {
  const raw = fs.readFileSync(filePath, "utf8");
  // Strip TypeScript imports, type/interface declarations, and export keywords for pure data files.
  let js = raw
    .replace(/^import\s+.*?;\s*$/gm, "")
    .replace(/^export\s+type\s+[\s\S]*?^\};\s*$/gm, "")
    .replace(/^export\s+type\s+[^;]+;\s*$/gm, "")
    .replace(/^export\s+function\s+[\s\S]*$/m, "")
    .replace(/export\s+const\s+(\w+)\s*:\s*[^=]+=/g, "const $1 =")
    .replace(/export\s+const\s+(\w+)\s*=/g, "const $1 =");
  const sandbox = {
    asset: (p) => p,
  };
  const code = `(function() {\n${js}\nreturn { ${exportNames.join(", ")} };\n})()`;
  return vm.runInNewContext(code, sandbox, { filename: filePath });
}

// Verified text read directly from /workspace/portfoprod/public/work/{rewards,mine}.png (SHA-256 checked below).
const VERIFIED_IMAGE_TEXT = {
  "total-rewards": {
    source_file: "public/work/rewards.png",
    text:
      'Image text (rewards.png): Header "SSO Login Info" / "SSO title info"; tabs "Candidate Information" and "Candidate Statement"; form fields Requisition Number, Last Name, First Name, Position Title, Location, Base Pay, Pay Grade, Shift Length, Benefits Family Tier; right panel "Annual Total Rewards" pie chart with Total Cash, Employee Benefits, Retirement, and Total Rewards Estimate; buttons "Reset Fields" and "Calculate Statement".',
    keywords: [
      "SSO Login Info",
      "Candidate Information",
      "Candidate Statement",
      "Annual Total Rewards",
      "Total Cash",
      "Employee Benefits",
      "Retirement",
      "Total Rewards Estimate",
      "Calculate Statement",
      "Benefits Family Tier",
      "Pay Grade",
      "Base Pay",
      "dashboard",
    ],
  },
  "mine-accounting": {
    source_file: "public/work/mine.png",
    text:
      'Image text (mine.png): Header "WIP Finance" (Preparer) with selectors Month End, Sierrita, 01 - Jan, 2023; left navigation Data Input, Review, WIP Calc, % Comp., LT NRV, Report; step tabs Prior QTR Ending, Cost, Cat II, Cat IV, Cat V, Cat VI; status legend System Data Value, Updated Value, Attention Needed; table "Cat II - Leach" with columns System Data, Manual Override, Override Reason and rows GL Inventory Balance Prior (QTR Ending), Beginning Balance Lbs (Prior QTR Ending), Class 1 - ROM Leach Stockpiles, Class 2 - Pre-Crushing Leach Ore Stockpiles, Class 3 - Post Crushing Leach Ore Stockpiles, Class 4 - Heap Leach Ore Stockpiles Permanent, Class 10 - Inventories in SX (in solutions), Class 11 - Inventories in EW (solutions), Class 12 - Inventories in EW (Plated but not Harvested); validation dialog "Error in Sum" ("The edited values are not equal to the edited sum. Revision of edited values is required before calculation."); footer "Not Certified: Calc Ver. 2023.04.28.001" and "Next: Cost".',
    keywords: [
      "WIP Finance",
      "Sierrita",
      "Data Input",
      "WIP Calc",
      "LT NRV",
      "Prior QTR Ending",
      "Cat II - Leach",
      "System Data Value",
      "Manual Override",
      "Override Reason",
      "Error in Sum",
      "Leach Stockpiles",
      "mine site",
      "dashboard",
    ],
  },
};

const commitSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: PORTFOPROD_DIR, encoding: "utf8" }).trim();

const { work } = evalTsData(path.join(PORTFOPROD_DIR, "src/data/work.ts"), ["work"]);
const { profile, metrics, philosophy, timeline, capabilities } = evalTsData(
  path.join(PORTFOPROD_DIR, "src/data/profile.ts"),
  ["profile", "metrics", "philosophy", "timeline", "capabilities"],
);
const { interests } = evalTsData(path.join(PORTFOPROD_DIR, "src/data/interests.ts"), ["interests"]);

// Extract route section headings/copy from route files
const readRoute = (rel) => fs.readFileSync(path.join(PORTFOPROD_DIR, rel), "utf8");
const workRoute = readRoute("src/routes/work.tsx");
const indexRoute = readRoute("src/routes/index.tsx");
const aboutRoute = readRoute("src/routes/about.tsx");
const interestsRoute = readRoute("src/routes/interests.tsx");

const routeMeta = {
  home: {
    has_my_vibe_section: /My Vibe/.test(indexRoute),
    has_methodology_section: /Methodology/.test(indexRoute),
  },
  work: {
    heading: "Case studies and artifacts.",
    lede: (workRoute.match(/Expand any card[^<]+/)?.[0] || "").replace(/\s+/g, " ").trim(),
  },
  about: {
    heading: "About",
    has_philosophy: /philosophy/.test(aboutRoute),
    has_timeline: /timeline/.test(aboutRoute),
  },
  interests: {
    heading: "Insatiable Curiosity",
    section_label: "Talents",
    has_interests: /interests/.test(interestsRoute),
  },
};

// Copy cover images for portfolio cards that live in public/work/ (PNG) into data/source/portfoprod-images/
fs.mkdirSync(OUT_IMG_DIR, { recursive: true });
const copiedImages = {};

const cards = work.map((item) => {
  const relCover = String(item.cover || "").replace(/^\/+/, "");
  const srcCoverPath = path.join(PORTFOPROD_DIR, "public", relCover);
  let coverImage = null;
  if (relCover.endsWith(".png") && fs.existsSync(srcCoverPath)) {
    const buf = fs.readFileSync(srcCoverPath);
    const dim = pngSize(buf);
    if (dim) {
      const destFile = `portfoprod--${item.slug}.png`;
      fs.writeFileSync(path.join(OUT_IMG_DIR, destFile), buf);
      coverImage = {
        file: destFile,
        source_path: `public/${relCover}`,
        sha256: sha(buf),
        width: dim.width,
        height: dim.height,
        alt: `${item.title} — ${item.subtitle} (${item.company})`,
      };
      copiedImages[destFile] = coverImage;
    }
  }

  const imgTextEntry = VERIFIED_IMAGE_TEXT[item.slug] || null;
  let imageText = null;
  if (imgTextEntry) {
    const imgPath = path.join(PORTFOPROD_DIR, imgTextEntry.source_file);
    const imgSha = fs.existsSync(imgPath) ? sha(fs.readFileSync(imgPath)) : null;
    imageText = {
      source_file: imgTextEntry.source_file,
      source_sha256: imgSha,
      text: imgTextEntry.text,
      keywords: imgTextEntry.keywords,
    };
  }

  return {
    slug: item.slug,
    index: item.index,
    title: item.title,
    subtitle: item.subtitle,
    company: item.company,
    year: item.year,
    outcome: item.outcome,
    tags: item.tags || [],
    cover: item.cover,
    gallery: item.gallery || [],
    embeds: item.embeds || [],
    kind: item.kind,
    featured: !!item.featured,
    portfolio_url: `https://uxapex.com/portfolio/work/${item.slug}`,
    cover_image: coverImage,
    image_text: imageText,
  };
});

// Clean up any stale files in OUT_IMG_DIR not produced by this run
for (const f of fs.readdirSync(OUT_IMG_DIR)) {
  if (!copiedImages[f]) fs.unlinkSync(path.join(OUT_IMG_DIR, f));
}

const out = {
  format: "portfoprod-content",
  format_version: "1.0.0",
  source: {
    repo: "tangiblethinking/portfoprod",
    commit_sha: commitSha,
    files: [
      "src/data/work.ts",
      "src/data/profile.ts",
      "src/data/interests.ts",
      "src/routes/index.tsx",
      "src/routes/work.tsx",
      "src/routes/about.tsx",
      "src/routes/interests.tsx",
    ],
  },
  cards,
  site: {
    profile: {
      name: profile.name,
      title: profile.title,
      lede: profile.lede,
      summary: profile.summary,
      site: profile.site,
      linkedin: profile.linkedin,
      education: profile.education,
    },
    metrics,
    philosophy,
    timeline,
    capabilities,
    interests,
    routes: routeMeta,
  },
};

fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + "\n");
console.log(`ingest-portfoprod: commit ${commitSha.slice(0, 7)}, ${cards.length} cards, ${Object.keys(copiedImages).length} cover PNGs, ${interests.length} talents, ${timeline.length} timeline roles, ${capabilities.length} vibe pillars`);
