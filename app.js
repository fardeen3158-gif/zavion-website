// Product and shop data come from content/*.json, which Pages CMS edits.
const $ = (selector) => document.querySelector(selector);
let settings = {};
let products = [];

const load = async (path) => {
  const response = await fetch(path, { cache: "no-cache" });
  if (!response.ok) throw new Error(path + " " + response.status);
  return response.json();
};

const price = (value) => `${settings.currency || ""} ${Number(value).toLocaleString("en-IN")}`;

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
};

function showProducts(category) {
  const list = products.filter((p) => !category || p.category === category);
  $("#grid").replaceChildren(...list.map((p) => {
    const card = element("button", "card", "");
    const image = document.createElement("img");
    if (p.image) image.src = p.image;
    image.alt = p.name;
    image.loading = "lazy";
    card.append(image, element("span", "name", p.name), element("span", "price", price(p.price)));
    if (p.soldout) card.append(element("span", "sold", "Sold out"));
    card.addEventListener("click", () => openProduct(p));
    return card;
  }));
  $("#status").textContent = list.length ? "" : "No products yet.";
  for (const button of $("#filters").children) {
    button.setAttribute("aria-pressed", button.dataset.category === category);
  }
}

function showFilters() {
  const categories = [...new Set(products.map((p) => p.category).filter(Boolean))];
  $("#filters").replaceChildren(...["", ...categories].map((category) => {
    const button = element("button", "", category || "All");
    button.dataset.category = category;
    button.addEventListener("click", () => showProducts(category));
    return button;
  }));
}

function openProduct(p) {
  const dialog = $("#detail");
  const image = dialog.querySelector("img");
  image.src = p.image || "";
  image.alt = p.name;
  dialog.querySelector("h3").textContent = p.name;
  dialog.querySelector(".price").textContent = price(p.price);
  dialog.querySelector(".description").textContent = p.description || "";

  const number = String(settings.whatsapp || "").replace(/\D/g, "");
  const order = dialog.querySelector(".order");
  order.hidden = p.soldout || !number;
  order.href = `https://wa.me/${number}?text=` +
    encodeURIComponent(`Hello ${settings.brand}, I want to order: ${p.name} (${price(p.price)})`);
  dialog.querySelector(".note").textContent =
    p.soldout ? "This product is sold out." : number ? "" : "WhatsApp number is not set yet.";
  dialog.showModal();
}

$("#detail .close").addEventListener("click", () => $("#detail").close());
$("#detail").addEventListener("click", (event) => { if (event.target === event.currentTarget) event.currentTarget.close(); });
$("#year").textContent = new Date().getFullYear();

Promise.all([load("content/settings.json"), load("content/products.json")])
  .then(([shop, data]) => {
    settings = shop;
    products = data.items || [];
    for (const node of document.querySelectorAll("[data-text]")) {
      node.textContent = settings[node.dataset.text] || "";
    }
    if (settings.logo) {
      const logo = document.createElement("img");
      logo.src = settings.logo;
      logo.alt = settings.brand;
      $("header .logo").replaceChildren(logo);
      const icon = document.createElement("link");
      icon.rel = "icon";
      icon.href = settings.logo;
      document.head.append(icon);
    }
    if (settings.hero) {
      $(".hero").style.backgroundImage =
        `linear-gradient(rgb(20 14 10 / .55), rgb(20 14 10 / .7)), url("${encodeURI(settings.hero)}")`;
    }
    const number = String(settings.whatsapp || "").replace(/\D/g, "");
    if (number) {
      $("#contact a").href = `https://wa.me/${number}`;
      $("#contact").hidden = false;
    }
    showFilters();
    showProducts("");
  })
  .catch((error) => {
    console.error(error);
    $("#status").textContent = "Products could not be loaded. Please refresh the page.";
  });
