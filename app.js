// Zavion Website 2.0.2
// Product and shop data come from content/*.json, which Pages CMS edits.
const HOME_TITLE = document.title; // the title written in index.html, used for search results
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const PAGE_SIZE = 12; // products shown per page; keeps the site fast even with hundreds of products

let settings = {};
let products = [];
const bySlug = new Map();
const state = { category: "", q: "", page: 1 };
// Each category has its own address: "Travel Bag" → /collection/travel-bag
const catSlug = (name) => String(name || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
let view = null;      // "home" | "shop" | "custom" | "reviews" | "product"
let depth = 0;        // product pages opened in a row (for the Back button)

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
const productUrl = (p) => `${location.origin}/product/${encodeURIComponent(p.slug)}`;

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
  card.href = `/product/${encodeURIComponent(p.slug)}`;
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
  const go = (n) => { state.page = n; showProducts(true); syncShopUrl(); };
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
      if (category === state.category && state.page === 1) return;
      // Go to the category's own address, e.g. /collection/wallet; the page then shows it.
      navigate(shopUrl({ category, page: 1 }), { keepScroll: true });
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
    syncShopUrl();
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
  const catLink = element("a", "", p.category || "");
  catLink.href = "/collection/" + catSlug(p.category);
  $(".pv-cat", root).replaceChildren(...(p.category ? [catLink] : []));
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
  else navigate("/collection"); // opened straight from a shared link
});

$("#product-view .share").addEventListener("click", async () => {
  const p = bySlug.get(pathInfo().slug);
  if (!p) return;
  try {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ title: p.name, url: productUrl(p) });
    else { await navigator.clipboard.writeText(productUrl(p)); toast("Link copied"); }
  } catch { /* cancelled */ }
});

/* ---------- phone menu (☰) ---------- */
{
  const header = $("header");
  const button = $(".menu-btn");
  const setOpen = (open) => {
    header.classList.toggle("open", open);
    button.setAttribute("aria-expanded", open);
    button.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  };
  button.addEventListener("click", () => setOpen(!header.classList.contains("open")));
  $("#site-nav").addEventListener("click", (e) => { if (e.target.closest("a")) setOpen(false); });
  document.addEventListener("click", (e) => { if (!header.contains(e.target)) setOpen(false); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") setOpen(false); });
}

/* ---------- pages and addresses ----------
   Home "/", Collection "/collection", Custom order "/custom-order", Reviews "/reviews", Product "/product/<name>".
   Pages change in the same window without reloading; the browser Back button works as usual. */
const SITE = "https://www.zavionbd.com";
const PAGES = { "/": "home", "/collection": "shop", "/custom-order": "custom", "/reviews": "reviews" };
const PAGE_PATHS = { home: "/", shop: "/collection", custom: "/custom-order", reviews: "/reviews" };
const PAGE_TITLES = { shop: "The Collection", custom: "Custom Order", reviews: "Customer Reviews" };

function pathInfo() {
  const path = location.pathname.replace(/\/index\.html$/, "/").replace(/\/+$/, "") || "/";
  const match = path.match(/^\/product\/([^/]+)$/);
  if (match) return { page: "product", slug: decodeURIComponent(match[1]) };
  const cat = path.match(/^\/collection\/([^/]+)$/);
  if (cat) return { page: "shop", category: decodeURIComponent(cat[1]).toLowerCase() };
  return { page: PAGES[path] || "missing" };
}

// Old links used "#..." addresses (e.g. "#product-wallet", "#shop"). Turn them into the new addresses.
function upgradeOldLink() {
  const hash = location.hash;
  const product = hash.match(/^#product-([^/?]+)/);
  if (product) return history.replaceState(null, "", "/product/" + product[1]);
  const old = { "#shop": "/collection", "#custom": "/custom-order", "#reviews": "/reviews" }[hash];
  if (old && (location.pathname === "/" || location.pathname.endsWith("/index.html"))) history.replaceState(null, "", old);
  if (/^\/shop\/?$/.test(location.pathname)) history.replaceState(null, "", "/collection" + location.hash); // "/shop" also works
}

function pageAllowed(page) {
  if (page === "custom") return !$("#custom").hidden;
  if (page === "reviews") return !$("#reviews").hidden;
  return page !== "missing";
}

function navigate(url, { keepScroll = false } = {}) {
  // Remember where the visitor was on this page, so Back returns to the same spot.
  history.replaceState({ ...(history.state || {}), scroll: scrollY }, "");
  history.pushState(keepScroll ? { scroll: scrollY, fresh: false } : { scroll: 0, fresh: true }, "", url);
  render();
}

// The Collection address for what is showing now: /collection/wallet?page=2&q=croc
function shopUrl({ category = state.category, page = state.page, q = state.q } = {}) {
  const params = new URLSearchParams();
  if (page > 1) params.set("page", page);
  if (q) params.set("q", q);
  const query = params.toString();
  return "/collection" + (category ? "/" + catSlug(category) : "") + (query ? "?" + query : "");
}
// Update the address without adding a Back step (page numbers and search).
function syncShopUrl() {
  if (view !== "shop") return;
  history.replaceState(history.state, "", shopUrl());
  shopTitle();
}
function shopTitle() {
  const brand = settings.brand || "Zavion";
  document.title = state.category ? `${state.category} — ${brand}` : `The Collection — ${brand}`;
  $('link[rel="canonical"]')?.setAttribute("href", SITE + "/collection" + (state.category ? "/" + catSlug(state.category) : ""));
}

// Read the category, page number and search from the address (so a reload keeps them).
function readShopUrl(info) {
  const params = new URLSearchParams(location.search);
  let category = "";
  if (info.category) {
    category = [...new Set(products.map((p) => p.category).filter(Boolean))].find((c) => catSlug(c) === info.category) || "";
    if (!category) history.replaceState(history.state, "", "/collection" + location.search); // unknown category
  }
  const page = Math.max(1, parseInt(params.get("page"), 10) || 1);
  const q = clean(params.get("q") || "");
  if (category !== state.category || page !== state.page || q !== state.q) {
    state.category = category;
    state.page = page;
    state.q = q;
    $("#search").value = q;
    showProducts();
  }
}

function render() {
  const info = pathInfo();
  let page = info.page;
  if (page !== "product" && !pageAllowed(page)) {
    history.replaceState(history.state, "", "/");
    page = "home";
  }
  const previous = view;
  const saved = history.state || {};

  // Product pages opened one after another count up, so "Back" returns to the page before the first one.
  if (page === "product") {
    if (saved.depth == null) {
      depth = previous === "product" ? depth + 1 : previous ? 1 : 0;
      history.replaceState({ ...saved, depth }, "");
    } else depth = saved.depth;
  }

  for (const node of $$(".page")) {
    const on = node.dataset.page === page;
    node.hidden = !on;
    if (on && previous && previous !== page) {
      node.classList.remove("page-in");
      void node.offsetWidth; // restart the fade
      node.classList.add("page-in");
    }
  }
  view = page;

  // The Collection shows whatever the address says: /collection = all, /collection/wallet = wallets.
  if (page === "shop") readShopUrl(info);

  if (page === "product") showProduct(bySlug.get(info.slug));
  else if (page === "shop") shopTitle();
  else document.title = page === "home" ? HOME_TITLE : `${PAGE_TITLES[page]} — ${settings.brand || "Zavion"}`;

  if (page !== "shop") {
    const path = page === "product" ? `/product/${encodeURIComponent(info.slug)}` : PAGE_PATHS[page];
    $('link[rel="canonical"]')?.setAttribute("href", SITE + path);
  }
  for (const link of $$("#site-nav a")) {
    if (link.dataset.nav === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }

  // Scroll: back/forward returns to the saved spot; a new page starts at the top (or at its #section).
  const target = location.hash.length > 1 ? document.getElementById(location.hash.slice(1)) : null;
  if (saved.fresh || previous === null) {
    if (target) requestAnimationFrame(() => target.scrollIntoView());
    else scrollTo({ top: 0, behavior: "instant" });
    if (saved.fresh) history.replaceState({ ...(history.state || {}), fresh: false }, "");
  } else {
    requestAnimationFrame(() => scrollTo({ top: saved.scroll || 0, behavior: "instant" }));
  }
}

// Links inside the site change the page in the same window instead of reloading.
document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const link = e.target.closest?.("a[href]");
  if (!link || link.target || link.hasAttribute("download")) return;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin) return;
  if (/^\/(media|content|api)\//.test(url.pathname) || /\.[a-z0-9]{2,5}$/i.test(url.pathname)) return;
  e.preventDefault();
  if (url.pathname === location.pathname && url.hash) {
    document.getElementById(url.hash.slice(1))?.scrollIntoView({ behavior: "smooth" });
    return;
  }
  const target = url.pathname + url.search + url.hash;
  if (target !== location.pathname + location.search + location.hash) navigate(target);
});
addEventListener("popstate", render);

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
  const seconds = Math.min(Math.max(Number(data?.seconds) || 4, 2), 60);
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
// Which leathers suit which products. "all" fits every product.
const LEATHER_GROUPS = { bags: "For wallets, belts & bags", jackets: "For jackets", all: "For any product" };
const groupOf = (value) => (LEATHER_GROUPS[clean(value).toLowerCase()] ? clean(value).toLowerCase() : "all");
const fits = (item, group) => !group || group === "all" || item.for === "all" || item.for === group;

function setupCustom(data) {
  const section = $("#custom");
  const on = data && data.enabled !== false && String(data.enabled).toLowerCase() !== "false";
  section.hidden = !on;
  for (const link of $$('[data-nav="custom"]')) link.hidden = !on;
  if (!on) return;

  const text = (key, fallback) => clean(data[key]) || fallback;
  $('[data-custom="title"]').textContent = text("title", "Custom Order");
  $('[data-custom="intro"]').textContent = text("intro", "");
  $('[data-custom="delivery"]').textContent = text("delivery", "2 to 3 weeks, depending on the order");

  // "Design your own" banner on the home page
  const bannerImage = clean(data.banner) || clean((Array.isArray(data.leathers) ? data.leathers : []).find((l) => clean(l?.image))?.image);
  $("#make").hidden = !bannerImage;
  if (bannerImage) {
    $("#make-img").src = src(bannerImage);
    $("#make-time").textContent = text("delivery", "2 to 3 weeks").replace(/,.*$/, "");
  }

  const steps = text("instructions", "").split(/\n+/).map(clean).filter(Boolean);
  $(".c-how", section).hidden = !steps.length;
  $("#c-steps").replaceChildren(...steps.map((step) => element("li", "", step.replace(/^[-•*\d.)\s]+/, ""))));

  const list = (key) => (Array.isArray(data[key]) ? data[key] : []);
  // Products can be plain names (older format) or { name, leather_for }.
  const types = list("types")
    .map((t) => (typeof t === "string" ? { name: clean(t), group: "all" } : { name: clean(t?.name), group: groupOf(t?.leather_for) }))
    .filter((t) => t.name);
  const kinds = list("kinds").filter((k) => clean(k?.name)).map((k) => ({ name: clean(k.name), description: clean(k.description), for: groupOf(k.for) }));
  const leathers = list("leathers").filter((l) => clean(l?.name)).map((l) => ({ name: clean(l.name), image: clean(l.image), description: clean(l.description), for: groupOf(l.for) }));
  const colours = list("colours").filter((c) => clean(c?.name));
  const choice = { type: "", kind: "", leather: "", colour: "" };
  const currentGroup = () => types.find((t) => t.name === choice.type)?.group || "";

  const option = (group, value, className) => {
    const label = element("label", className);
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "c-" + group;
    input.value = value;
    input.checked = choice[group] === value;
    input.addEventListener("change", () => {
      choice[group] = value;
      if (group === "type") { showKinds(); showLeathers(); }
      update();
    });
    label.append(input);
    return label;
  };

  $("#c-types-set").hidden = !types.length;
  $("#c-types").replaceChildren(...types.map((t) => {
    const label = option("type", t.name, "c-chip");
    label.append(element("span", "", t.name));
    return label;
  }));

  function showKinds() {
    const shown = kinds.filter((k) => fits(k, currentGroup()));
    if (!shown.some((k) => k.name === choice.kind)) choice.kind = "";
    $("#c-kinds-set").hidden = !shown.length;
    $("#c-kinds").replaceChildren(...shown.map((k) => {
      const label = option("kind", k.name, "c-kind");
      label.append(element("span", "c-name", k.name));
      if (k.description) label.append(element("span", "c-desc", k.description));
      return label;
    }));
  }

  const leatherCard = (l) => {
    const label = option("leather", l.name, "c-leather");
    const pic = element("span", "c-pic");
    if (l.image) {
      const img = document.createElement("img");
      img.src = src(l.image);
      img.alt = `${l.name} leather sample`;
      img.loading = "lazy";
      img.decoding = "async";
      pic.append(img);
    } else pic.append(element("span", "c-soon", "Photo coming soon"));
    label.append(pic, element("span", "c-name", l.name));
    if (l.description) label.append(element("span", "c-desc", l.description));
    return label;
  };

  function showLeathers() {
    const group = currentGroup();
    const shown = leathers.filter((l) => fits(l, group));
    if (!shown.some((l) => l.name === choice.leather)) choice.leather = "";
    $("#c-leathers-set").hidden = !leathers.length;
    const box = $("#c-leathers");
    const hint = $("#c-leathers-hint");
    if (group && group !== "all") {
      // A product is chosen: show only the leathers made for it.
      hint.textContent = `Showing leathers ${LEATHER_GROUPS[group].toLowerCase()}.`;
      const grid = element("div", "c-leathers");
      grid.append(...shown.map(leatherCard));
      if (!shown.length) grid.append(element("p", "c-hint", "Tell us in the notes which leather you would like."));
      box.replaceChildren(grid);
    } else {
      // No product chosen yet: show every leather, sorted under headings.
      hint.textContent = types.length ? "Choose a product above to see only the leathers made for it." : "";
      const order = ["bags", "jackets", "all"].filter((g) => shown.some((l) => l.for === g));
      box.replaceChildren(...order.map((g) => {
        const part = element("div", "c-group");
        if (order.length > 1) part.append(element("h3", "c-group-title", LEATHER_GROUPS[g]));
        const grid = element("div", "c-leathers");
        grid.append(...shown.filter((l) => l.for === g).map(leatherCard));
        part.append(grid);
        return part;
      }));
    }
  }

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

  showKinds();
  showLeathers();
  // Number the steps that are showing: 1, 2, 3…
  const numberSteps = () => $$("#c-form fieldset:not([hidden]) legend b").forEach((b, i) => { b.textContent = i + 1; });

  const notebox = $("#c-notebox");
  const order = $("#c-order");
  const number = waNumber();
  order.hidden = !number;
  $("#c-note").textContent = number ? "" : "WhatsApp number is not set yet.";

  const missing = () => [
    types.length && !choice.type && "a product",
    !$("#c-kinds-set").hidden && !choice.kind && "a leather type",
    !$("#c-leathers-set").hidden && leathers.some((l) => fits(l, currentGroup())) && !choice.leather && "a leather sample",
    colours.length && !choice.colour && "a colour",
  ].filter(Boolean);

  function update() {
    numberSteps();
    const picked = [choice.type, choice.kind, choice.leather, choice.colour].filter(Boolean);
    $("#c-summary").textContent = picked.length ? "Your choice: " + picked.join("  ·  ") : "";
    if (!missing().length) $("#c-error").textContent = "";
    const note = clean(notebox.value);
    const message = [
      `Hello ${settings.brand || "Zavion"}, I would like a custom order.`,
      choice.type && `Product: ${choice.type}`,
      choice.kind && `Leather type: ${choice.kind}`,
      choice.leather && `Leather sample: ${choice.leather}`,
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
    const words = need.length > 1 ? need.slice(0, -1).join(", ") + " and " + need.at(-1) : need[0];
    $("#c-error").textContent = `Please choose ${words} first.`;
  });
  $("#c-form").addEventListener("submit", (e) => e.preventDefault());
  update();
}

/* ---------- customer reviews ---------- */
// Customers send a review on WhatsApp. Only reviews you add in Pages CMS (and don't tick "Hide") appear here.
function reviewCard(r) {
  const card = element("figure", "r-card");
  const stars = Math.round(Math.min(Math.max(Number(r.rating) || 0, 0), 5));
  if (stars) {
    const row = element("span", "r-stars", "★".repeat(stars) + "☆".repeat(5 - stars));
    row.setAttribute("aria-label", `${stars} out of 5 stars`);
    card.append(row);
  }
  if (clean(r.photo)) {
    const img = document.createElement("img");
    img.src = src(clean(r.photo));
    img.alt = clean(r.name) ? `Photo from ${clean(r.name)}` : "Customer photo";
    img.loading = "lazy";
    img.decoding = "async";
    card.append(img);
  }
  if (clean(r.text)) card.append(element("blockquote", "r-text", clean(r.text)));
  const who = element("figcaption", "r-who");
  if (clean(r.name)) who.append(element("span", "r-name", clean(r.name)));
  const meta = [clean(r.location), clean(r.product)].filter(Boolean).join(" · ");
  if (meta) who.append(element("span", "r-meta", meta));
  if (who.childNodes.length) card.append(who);
  return card;
}

function setupReviews(data) {
  const section = $("#reviews");
  const on = !!data && data.enabled !== false && String(data.enabled).toLowerCase() !== "false";
  section.hidden = !on;
  for (const link of $$('[data-nav="reviews"]')) link.hidden = !on;
  if (!on) return;

  const isOff = (v) => v === true || String(v).toLowerCase() === "true";
  const items = (Array.isArray(data.items) ? data.items : []).filter((r) => !isOff(r?.hidden) && (clean(r?.text) || clean(r?.photo)));
  $('[data-reviews="title"]').textContent = clean(data.title) || "What Our Customers Say";
  $('[data-reviews="intro"]').textContent = clean(data.intro);
  $("#r-empty").hidden = !!items.length;
  $("#r-track").replaceChildren(...items.map(reviewCard));

  /* write-a-review form */
  const number = waNumber();
  const form = $("#r-form");
  const open = $("#r-open");
  $(".r-write", section).hidden = !number;
  open.addEventListener("click", () => {
    form.hidden = !form.hidden;
    open.setAttribute("aria-expanded", !form.hidden);
    open.textContent = form.hidden ? "Write a review" : "Close";
    if (!form.hidden) $("#r-name").focus();
  });
  $("#r-products").replaceChildren(...products.map((p) => { const o = document.createElement("option"); o.value = p.name; return o; }));

  let rating = 0;
  const starRow = $(".r-starrow", form);
  const starButtons = [1, 2, 3, 4, 5].map((n) => {
    const b = element("button", "r-star", "★");
    b.type = "button";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-label", `${n} star${n > 1 ? "s" : ""}`);
    b.addEventListener("click", () => { rating = n; paint(); update(); });
    return b;
  });
  starRow.replaceChildren(...starButtons);
  const paint = () => starButtons.forEach((b, i) => { b.classList.toggle("on", i < rating); b.setAttribute("aria-checked", i + 1 === rating); });

  const field = (id) => clean($(id).value);
  const send = $("#r-send");
  function update() {
    if (rating && field("#r-name") && field("#r-text")) $("#r-error").textContent = "";
    const message = [
      `Hello ${settings.brand || "Zavion"}, here is my review:`,
      rating && `Rating: ${"★".repeat(rating)}${"☆".repeat(5 - rating)} (${rating}/5)`,
      field("#r-name") && `Name: ${field("#r-name")}`,
      field("#r-city") && `City: ${field("#r-city")}`,
      field("#r-product") && `Product: ${field("#r-product")}`,
      field("#r-text") && `Review: ${field("#r-text")}`,
    ].filter(Boolean).join("\n");
    send.href = `https://wa.me/${number}?text=` + encodeURIComponent(message);
  }
  for (const id of ["#r-name", "#r-city", "#r-product", "#r-text"]) $(id).addEventListener("input", update);
  const missingText = () => {
    const need = [!rating && "a star rating", !field("#r-name") && "your name", !field("#r-text") && "your review"].filter(Boolean);
    return need.length ? `Please add ${need.length > 1 ? need.slice(0, -1).join(", ") + " and " + need.at(-1) : need[0]}.` : "";
  };
  send.addEventListener("click", (e) => {
    const problem = missingText();
    if (!problem) return;
    e.preventDefault();
    $("#r-error").textContent = problem;
  });

  /* Direct review inbox (Cloudflare). If it is set up, reviews go straight to Pages CMS
     with "Hide" ticked; otherwise the form keeps sending on WhatsApp. */
  let direct = false, widget = null, token = "";
  const submit = $("#r-submit");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!direct) return;
    const problem = missingText();
    if (problem) { $("#r-error").textContent = problem; return; }
    if (!token) { $("#r-error").textContent = "Please wait a moment for the security check, then try again."; return; }
    submit.disabled = true;
    submit.textContent = "Sending…";
    try {
      const response = await fetch("/api/review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          rating, token,
          name: field("#r-name"), city: field("#r-city"), product: field("#r-product"), text: field("#r-text"),
          website: field("#r-website"),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "Your review could not be sent.");
      form.hidden = true;
      open.hidden = true;
      $("#r-done").hidden = false;
    } catch (error) {
      $("#r-error").textContent = error.message + (number ? " You can also send it on WhatsApp." : "");
      send.hidden = !number; // offer WhatsApp as a backup
      if (window.turnstile && widget != null) { window.turnstile.reset(widget); token = ""; }
    } finally {
      submit.disabled = false;
      submit.textContent = "Submit review";
    }
  });

  fetch("/api/review", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((info) => {
      if (!info?.enabled || !info.siteKey) return;
      direct = true;
      $(".r-write", section).hidden = false;
      send.hidden = true;
      submit.hidden = false;
      $("#r-help").textContent = "We read every review before it appears on the website.";
      const box = $("#r-turnstile");
      box.hidden = false;
      const render = () => {
        widget = window.turnstile.render(box, {
          sitekey: info.siteKey,
          theme: "light",
          callback: (t) => { token = t; },
          "expired-callback": () => { token = ""; },
          "error-callback": () => { token = ""; },
        });
      };
      // Load the security check only when the customer opens the form.
      open.addEventListener("click", () => {
        if (widget != null || form.hidden) return;
        if (window.turnstile) return render();
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.onload = render;
        document.head.append(script);
      });
    })
    .catch(() => {});
  update();
}

/* ---------- featured products on the home page ---------- */
function showFeatured() {
  const yes = (v) => v === true || String(v).toLowerCase() === "true";
  const picked = products.filter((p) => yes(p.featured));
  const list = (picked.length ? picked : products).slice(0, 8);
  $("#featured").hidden = !list.length;
  $("#featured-grid").replaceChildren(...list.map(productCard));
}

/* ---------- boot ---------- */
$("#year").textContent = new Date().getFullYear();

Promise.all([
  load("/content/settings.json"),
  load("/content/products.json"),
  load("/content/custom.json").catch(() => null),      // optional: custom order section
  load("/content/home-slides.json").catch(() => null), // optional: home page background slides
  load("/content/reviews.json").catch(() => null),     // optional: customer reviews
])
  .then(([shop, data, customData, slideData, reviewData]) => {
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
    try { setupReviews(reviewData); } catch (error) { console.error(error); }
    showFilters();
    showProducts();
    try { showFeatured(); } catch (error) { console.error(error); }
    $("#status").textContent = products.length ? "" : "No products yet.";
    upgradeOldLink();
    render();
  })
  .catch((error) => {
    console.error(error);
    $("#status").textContent = "Products could not be loaded. Please refresh the page.";
  });
