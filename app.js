// Product and shop data come from content/*.json, which Pages CMS edits.
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const PAGE_SIZE = 12; // products shown per page; keeps the site fast even with hundreds of products

let settings = {};
let products = [];
const bySlug = new Map();
const state = { category: "", q: "", page: 1 };
let view = null;      // "home" | "product"
let homeScroll = 0;   // where the visitor was on the collection before opening a product
let depth = 0;        // product pages opened since the collection (for the Back button)
let wantTarget = "";  // section to jump to when leaving a product page (Back button or a menu link)

if ("scrollRestoration" in history) history.scrollRestoration = "manual";

const load = async (path) => {
  const response = await fetch(path, { cache: "no-cache" });
  if (!response.ok) throw new Error(path + " " + response.status);
  return response.json();
};

const clean = (value) => String(value ?? "").trim();
const price = (value) => `${settings.currency || ""} ${Number(value).toLocaleString("en-IN")}`.trim();
const slugify = (text) => clean(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const src = (path) => (path ? encodeURI(path) : "");
const waNumber = () => String(settings.whatsapp || "").replace(/\D/g, "");
const isHidden = (p) => p.hidden === true || String(p.hidden).toLowerCase() === "true";

// Works out the discounted price. discount_type is "percent" (default) or "amount".
function applyDiscount(p) {
  const base = Number(p.price) || 0;
  const d = Number(p.discount) || 0;
  let final = base;
  let label = "";
  if (d > 0 && base > 0) {
    if (p.discount_type === "amount") {
      if (d < base) { final = base - d; label = `${price(d)} OFF`; }
    } else if (d < 100) {
      final = Math.round(base * (1 - d / 100));
      label = `${+d.toFixed(1)}% OFF`;
    }
  }
  return { final, label, sale: final < base, saved: base - final };
}

function priceNode(p, className = "price") {
  const node = element(className.startsWith("pv") ? "p" : "span", className);
  node.append(element("span", "now", price(p.final)));
  if (p.sale) node.append(element("del", "was", price(p.price)));
  return node;
}
const productUrl = (p) => `${location.origin}${location.pathname}#product-${p.slug}`;

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

/* ---------- contact links (top bar, footer, contact section) ---------- */
const socialUrl = (value, host) => {
  const v = clean(value);
  if (!v) return "";
  if (/^https?:\/\//i.test(v)) return v;
  if (/^(www\.)?(facebook|instagram|fb)\./i.test(v)) return "https://" + v;
  return `https://${host}/` + v.replace(/^@/, "");
};

function setContact() {
  const number = waNumber();
  const phone = clean(settings.phone) || (number ? "+" + number : "");
  const links = {
    phone: phone && { href: "tel:" + phone.replace(/[^\d+]/g, ""), text: phone },
    whatsapp: number && { href: "https://wa.me/" + number },
    facebook: socialUrl(settings.facebook, "facebook.com") && { href: socialUrl(settings.facebook, "facebook.com") },
    instagram: socialUrl(settings.instagram, "instagram.com") && { href: socialUrl(settings.instagram, "instagram.com") },
  };
  for (const node of $$("[data-contact]")) {
    const link = links[node.dataset.contact];
    node.hidden = !link;
    if (!link) continue;
    node.href = link.href;
    if (link.text) $("span", node).textContent = link.text;
  }
  $("#topbar").hidden = !$$("#topbar [data-contact]").some((node) => !node.hidden);
  $("#contact").hidden = !number;
}

/* ---------- collection: cards, filters, search, pages ---------- */
function productCard(p, index) {
  const card = element("a", "card");
  card.href = `#product-${p.slug}`;
  card.style.setProperty("--i", index);
  const image = document.createElement("img");
  if (p.image) image.src = src(p.image);
  image.alt = p.name;
  image.width = 400;
  image.height = 500;
  image.loading = "lazy";
  image.decoding = "async";
  const thumb = element("span", "thumb");
  thumb.append(image);
  if (p.sale) thumb.append(element("span", "badge", p.label));
  card.append(thumb);
  if (p.category) card.append(element("span", "cat", p.category));
  card.append(element("span", "name", p.name), priceNode(p));
  if (p.soldout) card.append(element("span", "sold", "Sold out"));
  return card;
}

const matches = () => {
  const q = state.q.toLowerCase();
  return products.filter((p) => (!state.category || p.category === state.category) && (!q || p.hay.includes(q)));
};

function pageList(page, pages) {
  const set = new Set([1, 2, pages - 1, pages, page - 1, page, page + 1]);
  const list = [];
  let last = 0;
  for (const n of [...set].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b)) {
    if (n - last === 2) list.push(last + 1);
    else if (n - last > 2) list.push("…");
    list.push(n);
    last = n;
  }
  return list;
}

function showPager(pages) {
  const pager = $("#pager");
  pager.hidden = pages < 2;
  if (pages < 2) return pager.replaceChildren();
  const go = (n) => { state.page = n; showProducts(true); };
  const button = (label, n, extra = "") => {
    const b = element("button", extra, label);
    b.type = "button";
    if (n === state.page && typeof label === "number") b.setAttribute("aria-current", "page");
    b.addEventListener("click", () => go(n));
    return b;
  };
  const prev = button("Prev", state.page - 1, "hide-sm");
  prev.disabled = state.page === 1;
  const next = button("Next", state.page + 1, "hide-sm");
  next.disabled = state.page === pages;
  pager.replaceChildren(prev, ...pageList(state.page, pages).map((n) => (n === "…" ? element("span", "gap", "…") : button(n, n))), next);
}

function showProducts(scrollToTop = false) {
  const list = matches();
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  state.page = Math.min(Math.max(1, state.page), pages);
  const start = (state.page - 1) * PAGE_SIZE;
  const slice = list.slice(start, start + PAGE_SIZE);

  const fragment = document.createDocumentFragment();
  slice.forEach((p, i) => fragment.append(productCard(p, i)));
  $("#grid").replaceChildren(fragment);

  $("#status").textContent = list.length ? "" : (state.q ? "No products match your search." : "No products yet.");
  $("#count").textContent = list.length
    ? `Showing ${start + 1}–${start + slice.length} of ${list.length}`
    : "";
  for (const button of $("#filters").children) {
    button.setAttribute("aria-pressed", button.dataset.category === state.category);
  }
  showPager(pages);
  if (scrollToTop) scrollTo({ top: $("#shop").offsetTop - 70, behavior: "smooth" });
}

function showFilters() {
  const categories = [...new Set(products.map((p) => p.category).filter(Boolean))];
  $("#filters").hidden = categories.length < 2;
  $("#filters").replaceChildren(...["", ...categories].map((category) => {
    const button = element("button", "", category || "All");
    button.type = "button";
    button.dataset.category = category;
    button.addEventListener("click", () => {
      state.category = category;
      state.page = 1;
      showProducts();
    });
    return button;
  }));
  $("#searchbox").hidden = products.length < 8;
}

let searchTimer;
$("#search").addEventListener("input", (event) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = clean(event.target.value);
    state.page = 1;
    showProducts();
  }, 150);
});

/* ---------- product page ---------- */
function toast(message) {
  const node = element("div", "toast", message);
  document.body.append(node);
  setTimeout(() => node.remove(), 2200);
}

let current = null;
let photoIndex = 0;

function updateOrderLink() {
  if (!current) return;
  const note = clean($("#product-view .pv-notebox").value);
  const cost = current.sale
    ? `${price(current.final)} — ${current.label}, was ${price(current.price)}`
    : price(current.price);
  const text = `Hello ${settings.brand}, I want to order: ${current.name} (${cost})` +
    (note ? `\nNote: ${note}` : "") + `\n${productUrl(current)}`;
  $("#product-view .pv-order").href = `https://wa.me/${waNumber()}?text=` + encodeURIComponent(text);
}
$("#product-view .pv-notebox").addEventListener("input", updateOrderLink);

function showPhoto(i) {
  const list = current.photos;
  photoIndex = (i + list.length) % list.length;
  const image = $("#product-view .pv-media img");
  image.src = src(list[photoIndex]);
  image.alt = `${current.name} — photo ${photoIndex + 1} of ${list.length}`;
  $$("#product-view .thumbs button").forEach((b, n) => b.setAttribute("aria-current", n === photoIndex));
}

function showPhotos(p) {
  current = p;
  const many = p.photos.length > 1;
  for (const b of $$("#product-view .nav")) b.hidden = !many;
  const thumbs = $("#product-view .thumbs");
  thumbs.hidden = !many;
  thumbs.replaceChildren(...(many ? p.photos : []).map((path, n) => {
    const b = element("button");
    b.type = "button";
    b.setAttribute("aria-label", `Show photo ${n + 1}`);
    const t = document.createElement("img");
    t.src = src(path);
    t.alt = "";
    t.loading = "lazy";
    t.decoding = "async";
    b.append(t);
    b.addEventListener("click", () => showPhoto(n));
    return b;
  }));
  showPhoto(0);
}

$("#product-view .prev").addEventListener("click", () => showPhoto(photoIndex - 1));
$("#product-view .next").addEventListener("click", () => showPhoto(photoIndex + 1));
{
  const media = $("#product-view .pv-media");
  let startX = null;
  media.addEventListener("touchstart", (e) => { startX = e.touches[0].clientX; }, { passive: true });
  media.addEventListener("touchend", (e) => {
    if (startX == null || !current || current.photos.length < 2) return;
    const dx = e.changedTouches[0].clientX - startX;
    if (Math.abs(dx) > 40) showPhoto(photoIndex + (dx < 0 ? 1 : -1));
    startX = null;
  }, { passive: true });
}
addEventListener("keydown", (e) => {
  if (view !== "product" || !current || current.photos.length < 2 || /^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName)) return;
  if (e.key === "ArrowLeft") showPhoto(photoIndex - 1);
  if (e.key === "ArrowRight") showPhoto(photoIndex + 1);
});

function showProduct(p) {
  const root = $("#product-view");
  if (!p) {
    current = null;
    $(".pv", root).hidden = true;
    $("#related").hidden = true;
    $(".trail", root).textContent = "";
    if (!$(".missing", root)) {
      const missing = element("div", "missing");
      missing.append(element("h2", "", "Product not found"), element("p", "", "This product is not available right now."));
      root.append(missing);
    }
    document.title = `Not found — ${settings.brand || "Zavion"}`;
    return;
  }
  $(".missing", root)?.remove();
  $(".pv", root).hidden = false;

  showPhotos(p);
  $(".pv-cat", root).textContent = p.category;
  $(".pv-name", root).textContent = p.name;
  const pvPrice = $(".pv-price", root);
  pvPrice.replaceChildren(element("span", "now", price(p.final)));
  if (p.sale) pvPrice.append(element("del", "was", price(p.price)), element("span", "save", (p.discount_type === "amount" ? `You save ${price(p.saved)}` : `${p.label} · You save ${price(p.saved)}`)));
  $(".pv-desc", root).textContent = p.description || "";
  $(".trail", root).textContent = [p.category, p.name].filter(Boolean).join("  /  ");
  document.title = `${p.name} — ${settings.brand || "Zavion"}`;

  const number = waNumber();
  const canOrder = !p.soldout && !!number;
  $(".pv-order", root).hidden = !canOrder;
  $(".note-field", root).hidden = !canOrder;
  $(".pv-notebox", root).value = "";
  current = p;
  updateOrderLink();
  $(".pv-note", root).textContent =
    p.soldout ? "This product is sold out. Message us on WhatsApp to ask about restocks." : number ? "" : "WhatsApp number is not set yet.";

  const related = [
    ...products.filter((q) => q !== p && q.category === p.category),
    ...products.filter((q) => q !== p && q.category !== p.category),
  ].slice(0, 4);
  $("#related").hidden = !related.length;
  $("#related-grid").replaceChildren(...related.map(productCard));
}

$("#product-view .back").addEventListener("click", () => {
  const steps = history.state?.depth || 0;
  if (steps > 0) history.go(-steps);
  else { wantTarget = "#shop"; location.hash = "#shop"; }
});

$("#product-view .share").addEventListener("click", async () => {
  const p = bySlug.get(history.state?.slug || decodeURIComponent(location.hash.replace("#product-", "")));
  if (!p) return;
  try {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ title: p.name, url: productUrl(p) });
    else { await navigator.clipboard.writeText(productUrl(p)); toast("Link copied"); }
  } catch { /* cancelled */ }
});

// A menu link (Collection, Custom order, Our story) clicked on a product page opens that section.
document.addEventListener("click", (e) => {
  const link = e.target.closest?.('a[href^="#"]');
  if (link && view === "product" && !link.getAttribute("href").startsWith("#product-")) wantTarget = link.getAttribute("href");
});

/* ---------- routing: #product-<slug> shows a product page, anything else shows the home page ---------- */
function route() {
  const match = location.hash.match(/^#product-([^/?]+)/);
  const previous = view;

  if (match) {
    if (previous === "home") homeScroll = scrollY;
    const slug = decodeURIComponent(match[1]);
    // Remember how many product pages deep this history entry is, so Back returns to the collection.
    const saved = history.state;
    if (saved?.slug === slug && saved.depth != null) depth = saved.depth;
    else {
      depth = previous === "home" ? 1 : previous === "product" ? depth + 1 : 0;
      history.replaceState({ slug, depth }, "", location.href);
    }
    view = "product";
    $("#home").hidden = true;
    $("#product-view").hidden = false;
    showProduct(bySlug.get(slug));
    scrollTo({ top: 0, behavior: "instant" });
    return;
  }

  view = "home";
  $("#product-view").hidden = true;
  $("#home").hidden = false;
  document.title = `${settings.brand || "Zavion"} — Leather Goods`;
  if (previous === "product") {
    const target = wantTarget && $(wantTarget);
    if (target) target.scrollIntoView({ behavior: "instant" });
    else scrollTo({ top: homeScroll, behavior: "instant" });
    wantTarget = "";
  } else if (previous === null) {
    const target = location.hash.length > 1 ? $(location.hash) : null;
    if (target) target.scrollIntoView();
  }
}

/* ---------- home page background slides (photos and short videos) ---------- */
const isVideo = (path) => /\.(mp4|webm|m4v|mov)$/i.test(path);

function setupSlides(data) {
  let list = (Array.isArray(data?.slides) ? data.slides : []).map(clean).filter(Boolean);
  if (!list.length && clean(settings.hero)) list = [clean(settings.hero)];
  if (!list.length) return;

  const hero = $(".hero");
  const box = $(".slides", hero);
  const dots = $(".dots", hero);
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const seconds = Math.min(Math.max(Number(data?.seconds) || 6, 2), 60);
  let index = 0;
  let timer = null;

  const slides = list.map((path, i) => {
    let node;
    if (isVideo(path)) {
      node = document.createElement("video");
      node.muted = true;
      node.defaultMuted = true;
      node.playsInline = true;
      node.setAttribute("muted", "");
      node.setAttribute("playsinline", "");
      node.loop = list.length === 1;
      node.preload = i === 0 ? "auto" : "metadata";
      node.src = src(path);
      node.addEventListener("ended", () => { if (slides[index] === node) go(index + 1); });
    } else {
      node = document.createElement("img");
      node.alt = "";
      node.decoding = "async";
      if (i === 0) { node.src = src(path); node.fetchPriority = "high"; }
      else node.dataset.src = src(path); // loaded a moment later so the first photo shows fast
    }
    node.className = "slide";
    box.append(node);
    return node;
  });
  hero.classList.add("has-slides");

  const loadAll = () => slides.forEach((n) => { if (n.dataset.src) { n.src = n.dataset.src; delete n.dataset.src; } });
  if (document.readyState === "complete") setTimeout(loadAll, 600);
  else addEventListener("load", () => setTimeout(loadAll, 600), { once: true });

  const many = slides.length > 1;
  $(".slide-ctrl", hero).hidden = !many;
  dots.replaceChildren(...(many ? slides : []).map((_, n) => {
    const b = element("button");
    b.type = "button";
    b.setAttribute("aria-label", `Show background ${n + 1} of ${slides.length}`);
    b.addEventListener("click", () => go(n));
    return b;
  }));

  function schedule() {
    clearTimeout(timer);
    if (!many || calm || document.hidden) return;
    const node = slides[index];
    // Photos stay for the set time; videos play to the end (at most 30 seconds).
    const wait = node.tagName === "VIDEO"
      ? (Number.isFinite(node.duration) && node.duration > 0 ? Math.min(node.duration, 30) : 30) * 1000 + 400
      : seconds * 1000;
    timer = setTimeout(() => go(index + 1), wait);
  }

  function go(n) {
    index = (n + slides.length) % slides.length;
    if (slides[index].dataset.src) loadAll();
    slides.forEach((node, i) => {
      const on = i === index;
      node.classList.toggle("on", on);
      if (node.tagName === "VIDEO") {
        if (on && !calm) { node.currentTime = 0; node.play().catch(() => {}); }
        else node.pause();
      }
    });
    $$("button", dots).forEach((b, i) => b.setAttribute("aria-current", i === index));
    schedule();
  }

  $(".sl-prev", hero).addEventListener("click", () => go(index - 1));
  $(".sl-next", hero).addEventListener("click", () => go(index + 1));

  // Swipe left or right on the home picture to change it.
  let startX = null, startY = null;
  hero.addEventListener("touchstart", (e) => { startX = e.touches[0].clientX; startY = e.touches[0].clientY; }, { passive: true });
  hero.addEventListener("touchend", (e) => {
    if (startX == null || !many) return;
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(index + (dx < 0 ? 1 : -1));
    startX = null;
  }, { passive: true });

  document.addEventListener("visibilitychange", () => {
    const node = slides[index];
    if (document.hidden) { clearTimeout(timer); if (node.tagName === "VIDEO") node.pause(); }
    else { if (node.tagName === "VIDEO" && !calm) node.play().catch(() => {}); schedule(); }
  });

  go(0);
}

/* ---------- custom order ---------- */
function setupCustom(data) {
  const section = $("#custom");
  const on = data && data.enabled !== false && String(data.enabled).toLowerCase() !== "false";
  section.hidden = !on;
  $('nav [data-nav="custom"]').hidden = !on;
  if (!on) return;

  const text = (key, fallback) => clean(data[key]) || fallback;
  $('[data-custom="title"]').textContent = text("title", "Custom Order");
  $('[data-custom="intro"]').textContent = text("intro", "");
  $('[data-custom="delivery"]').textContent = text("delivery", "2 to 3 weeks, depending on the order");
  $(".c-time", section).hidden = !text("delivery", "x");

  const steps = text("instructions", "").split(/\n+/).map(clean).filter(Boolean);
  $(".c-how", section).hidden = !steps.length;
  $("#c-steps").replaceChildren(...steps.map((step) => element("li", "", step.replace(/^[-•*\d.)\s]+/, ""))));

  const types = (Array.isArray(data.types) ? data.types : []).map(clean).filter(Boolean);
  const leathers = (Array.isArray(data.leathers) ? data.leathers : []).filter((l) => clean(l?.name));
  const colours = (Array.isArray(data.colours) ? data.colours : []).filter((c) => clean(c?.name));
  const choice = { type: "", leather: "", colour: "" };

  const option = (group, value, className) => {
    const label = element("label", className);
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "c-" + group;
    input.value = value;
    input.addEventListener("change", () => { choice[group] = value; update(); });
    label.append(input);
    return label;
  };

  $("#c-types-set").hidden = !types.length;
  $("#c-types").replaceChildren(...types.map((t) => {
    const label = option("type", t, "c-chip");
    label.append(element("span", "", t));
    return label;
  }));

  $("#c-leathers-set").hidden = !leathers.length;
  $("#c-leathers").replaceChildren(...leathers.map((l) => {
    const name = clean(l.name);
    const label = option("leather", name, "c-leather");
    const pic = element("span", "c-pic");
    if (clean(l.image)) {
      const img = document.createElement("img");
      img.src = src(clean(l.image));
      img.alt = `${name} leather sample`;
      img.loading = "lazy";
      img.decoding = "async";
      pic.append(img);
    }
    label.append(pic, element("span", "c-name", name));
    if (clean(l.description)) label.append(element("span", "c-desc", clean(l.description)));
    return label;
  }));

  $("#c-colours-set").hidden = !colours.length;
  $("#c-colours").replaceChildren(...colours.map((c) => {
    const name = clean(c.name);
    const label = option("colour", name, "c-colour");
    const dot = element("span", "c-dot");
    if (clean(c.image)) dot.style.backgroundImage = `url("${src(clean(c.image))}")`;
    else if (/^#?[0-9a-f]{3,8}$/i.test(clean(c.hex))) dot.style.backgroundColor = clean(c.hex).replace(/^#?/, "#");
    label.append(dot, element("span", "c-name", name));
    return label;
  }));

  const notebox = $("#c-notebox");
  const order = $("#c-order");
  const number = waNumber();
  order.hidden = !number;
  $("#c-note").textContent = number ? "" : "WhatsApp number is not set yet.";

  const missing = () => [
    types.length && !choice.type && "a product",
    leathers.length && !choice.leather && "a leather",
    colours.length && !choice.colour && "a colour",
  ].filter(Boolean);

  function update() {
    const picked = [choice.type, choice.leather && `${choice.leather} leather`, choice.colour].filter(Boolean);
    $("#c-summary").textContent = picked.length ? "Your choice: " + picked.join("  ·  ") : "";
    if (!missing().length) $("#c-error").textContent = "";
    const note = clean(notebox.value);
    const message = [
      `Hello ${settings.brand || "Zavion"}, I would like a custom order.`,
      choice.type && `Product: ${choice.type}`,
      choice.leather && `Leather: ${choice.leather}`,
      choice.colour && `Colour: ${choice.colour}`,
      note && `Notes: ${note}`,
    ].filter(Boolean).join("\n");
    order.href = `https://wa.me/${number}?text=` + encodeURIComponent(message);
  }

  notebox.addEventListener("input", update);
  order.addEventListener("click", (e) => {
    const need = missing();
    if (!need.length) return;
    e.preventDefault();
    const list = need.length > 1 ? need.slice(0, -1).join(", ") + " and " + need.at(-1) : need[0];
    $("#c-error").textContent = `Please choose ${list} first.`;
  });
  $("#c-form").addEventListener("submit", (e) => e.preventDefault());
  update();
}

/* ---------- boot ---------- */
$("#year").textContent = new Date().getFullYear();

Promise.all([
  load("content/settings.json"),
  load("content/products.json"),
  load("content/custom.json").catch(() => null),      // optional: custom order section
  load("content/home-slides.json").catch(() => null), // optional: home page background slides
])
  .then(([shop, data, customData, slideData]) => {
    settings = shop;
    products = (data.items || [])
      .filter((p) => clean(p.name) && !isHidden(p))
      .map((p) => {
        const name = clean(p.name);
        const category = clean(p.category);
        const description = clean(p.description);
        let slug = slugify(p.slug) || slugify(name) || "item";
        for (let n = 2; bySlug.has(slug); n++) slug = `${slugify(p.slug) || slugify(name) || "item"}-${n}`;
        const gallery = (Array.isArray(p.gallery) ? p.gallery : []).map(clean).filter(Boolean);
        const image = clean(p.image) || gallery[0] || "";
        const photos = [...new Set([image, ...gallery].filter(Boolean))];
        const item = { ...p, ...applyDiscount(p), image, photos, name, category, description, slug, hay: `${name} ${category} ${description}`.toLowerCase() };
        bySlug.set(slug, item);
        return item;
      });

    for (const node of $$("[data-text]")) node.textContent = settings[node.dataset.text] || "";
    if (settings.logo) {
      const logo = document.createElement("img");
      logo.src = src(settings.logo);
      logo.alt = settings.brand;
      $("header .logo").replaceChildren(logo);
      const icon = document.createElement("link");
      icon.rel = "icon";
      icon.href = src(settings.logo);
      document.head.append(icon);
    }
    // New features run on their own, so a problem in one can never stop the products from showing.
    try { setupSlides(slideData); } catch (error) { console.error(error); }
    setContact();
    try { setupCustom(customData); } catch (error) { console.error(error); }
    showFilters();
    showProducts();
    $("#status").textContent = products.length ? "" : "No products yet.";
    route();
    addEventListener("hashchange", route);
  })
  .catch((error) => {
    console.error(error);
    $("#status").textContent = "Products could not be loaded. Please refresh the page.";
  });
