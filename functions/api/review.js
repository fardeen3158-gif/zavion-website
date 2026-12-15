// Customer review inbox.
// A customer sends a review from the website. It is checked for bots (Cloudflare Turnstile),
// then saved into content/reviews.json on GitHub with "Hide" ticked.
// Nothing shows on the website until you untick "Hide" in Pages CMS.
//
// Cloudflare Pages settings needed (Settings → Variables and Secrets):
//   GITHUB_TOKEN        (Secret)  fine-grained token: this repo only, Contents read and write
//   TURNSTILE_SECRET    (Secret)  Turnstile widget secret key
//   TURNSTILE_SITE_KEY  (Text)    Turnstile widget site key
//   GITHUB_REPO         (Text)    fardeen3158-gif/zavion-website   (optional, this is the default)
//   GITHUB_BRANCH       (Text)    main                              (optional, this is the default)
//   MAX_WAITING         (Text)    30  most reviews waiting for approval at once (optional, default 30)
//
// Safety limits:
//   - Every review must pass Cloudflare Turnstile, so bots are stopped before anything is saved.
//   - If MAX_WAITING reviews are already waiting (Hide ticked), new ones are refused until you
//     approve or delete some in Pages CMS. This caps GitHub saves and Cloudflare builds.
//   - The same review text sent twice is saved only once.

const FILE = "content/reviews.json";
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const ready = (env) => Boolean(env.GITHUB_TOKEN && env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY);

// The website asks this first: if the inbox is set up it shows the direct form, otherwise WhatsApp.
export function onRequestGet({ env }) {
  return json(ready(env) ? { enabled: true, siteKey: env.TURNSTILE_SITE_KEY } : { enabled: false });
}

const text = (value, max) => String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);

// GitHub stores file contents as base64; these keep Bangla and other non-English text intact.
const toBase64 = (str) => {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const fromBase64 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

async function github(env, path, init = {}) {
  const repo = env.GITHUB_REPO || "fardeen3158-gif/zavion-website";
  return fetch(`https://api.github.com/repos/${repo}/${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "zavion-review-inbox",
      ...(init.body ? { "content-type": "application/json" } : {}),
    },
  });
}

async function saveReview(env, review) {
  const branch = env.GITHUB_BRANCH || "main";
  // Two tries, in case Pages CMS saved the same file at the same moment.
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await github(env, `contents/${FILE}?ref=${encodeURIComponent(branch)}`);
    let data = { enabled: true, title: "What Our Customers Say", intro: "", items: [] };
    let sha;
    if (current.ok) {
      const file = await current.json();
      sha = file.sha;
      try { data = JSON.parse(fromBase64(file.content)); } catch { throw new Error("reviews.json could not be read"); }
    } else if (current.status !== 404) {
      throw new Error(`GitHub read failed (${current.status})`);
    }
    if (!Array.isArray(data.items)) data.items = [];
    const waiting = data.items.filter((r) => r && (r.hidden === true || String(r.hidden).toLowerCase() === "true")).length;
    const limit = Math.max(1, Number(env.MAX_WAITING) || 30);
    if (waiting >= limit) return "full";
    const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
    if (data.items.some((r) => r && same(r.text, review.text) && same(r.name, review.name))) return "duplicate";
    data.items.push(review);

    const put = await github(env, `contents/${FILE}`, {
      method: "PUT",
      body: JSON.stringify({
        message: `New review from ${review.name} (waiting for approval)`,
        content: toBase64(JSON.stringify(data, null, 2) + "\n"),
        branch,
        ...(sha ? { sha } : {}),
      }),
    });
    if (put.ok) return "saved";
    if (put.status !== 409 && put.status !== 422) throw new Error(`GitHub save failed (${put.status})`);
  }
  throw new Error("GitHub save failed after retry");
}

export async function onRequestPost({ request, env }) {
  if (!ready(env)) return json({ ok: false, error: "Reviews inbox is not set up yet." }, 503);

  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "Bad request." }, 400); }

  // Hidden "website" box: people never fill it, simple bots do.
  if (text(body.website, 200)) return json({ ok: true });

  const review = {
    name: text(body.name, 60),
    location: text(body.city, 40),
    product: text(body.product, 80),
    rating: Math.round(Number(body.rating)),
    text: text(body.text, 800),
    hidden: true,
  };
  if (!review.name || !review.text || !(review.rating >= 1 && review.rating <= 5)) {
    return json({ ok: false, error: "Please add a star rating, your name and your review." }, 400);
  }
  if (!review.location) delete review.location;
  if (!review.product) delete review.product;

  // Bot check
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", text(body.token, 4096));
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) form.append("remoteip", ip);
  const check = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form })
    .then((r) => r.json())
    .catch(() => ({ success: false }));
  if (!check.success) return json({ ok: false, error: "Could not confirm you are not a robot. Please try again." }, 403);

  let result;
  try {
    result = await saveReview(env, review);
  } catch (error) {
    console.error(error);
    return json({ ok: false, error: "Sorry, your review could not be sent right now." }, 502);
  }
  if (result === "full") {
    return json({ ok: false, error: "We are receiving a lot of reviews right now. Please try again later." }, 429);
  }
  return json({ ok: true }); // "saved", or "duplicate" (already received, nothing new saved)
}
