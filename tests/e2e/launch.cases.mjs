// Regression cases for the pre-launch review (N-01 … N-14 in findings.md).
import {
  alphaOf,
  assert,
  colorOf,
  env,
  holds,
  inlinePages,
  isThemed,
  luminanceOf,
  newPage,
  poll,
  ratioOf,
  setPreferences,
  settle,
  test,
  waitThemed,
} from "./harness.mjs";

const HOST = "127.0.0.1";
const page = (css, body) =>
  `<!doctype html><meta charset="utf-8"><title>Fixture</title><style>
body{background:#fff;color:#111;font:16px system-ui;margin:0}${css}</style><body>${body}`;

/** The colour actually on screen at a point (what a reader sees through every layer). */
async function pixel(target, x, y) {
  const shot = await target.screenshot({ clip: { x, y, width: 1, height: 1 } });
  return target.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const context = new OffscreenCanvas(1, 1).getContext("2d");
    context.drawImage(bitmap, 0, 0);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  }, shot.toString("base64"));
}

// ------------------------------------------------------------------ N-01
inlinePages["/n01"] = page(
  "div{background:#f00;width:100px;height:100px}iframe{border:0;width:100px;height:100px;display:block}",
  '<div></div><iframe src="/n01-frame"></iframe>',
);
inlinePages["/n01-frame"] = page("body{background:#f00}", "");

test("[N-01] Grayscale mode takes the colour out of the page, once", async () => {
  await setPreferences({
    defaults: {
      mode: "grayscale",
      darkBackground: 12,
      darkContrast: 62,
      sepiaIntensity: 58,
      grayscaleIntensity: 50,
      warmth: 35,
    },
  });
  const target = await newPage("/n01");
  await waitThemed(target);
  assert.equal(await colorOf(target, "html", "filter"), "grayscale(0.5)");
  const top = await pixel(target, 50, 50);
  const [red, green] = top.match(/\d+/g).map(Number);
  assert.ok(red < 200 && green > 10, `half-desaturated red is ${top}`);
  assert.equal(await pixel(target, 50, 150), top, "an embedded frame is not filtered twice");
});

// ------------------------------------------------------------------ N-03
inlinePages["/n03"] = page(
  `body{transition:background-color .3s,color .3s}
   .card{background:#fafafa;color:#222;transition:all .3s;padding:8px}
   .btn{background:#1a73e8;color:#fff;transition:all .3s}`,
  '<div class="card"><p>Card</p><button class="btn">Go</button></div>',
);

test("[N-03] colour transitions neither turn Nero off nor get mapped twice", async () => {
  const target = await newPage("/n03");
  await settle(target);
  const read = async () => ({
    page: await colorOf(target, "body", "backgroundColor"),
    card: await colorOf(target, ".card", "backgroundColor"),
    text: await colorOf(target, ".card p"),
    button: await colorOf(target, ".btn", "backgroundColor"),
  });
  const first = await read();
  assert.ok(luminanceOf(first.card) < 0.05, `card is ${first.card}`);
  // A class on <body> re-runs native-dark detection, one on the card a re-read.
  await target.evaluate(() => {
    document.body.classList.add("scrolled");
    document.querySelector(".card").classList.add("open");
  });
  await holds(() => isThemed(target), Boolean, { duration: 900, message: "page stays themed" });
  assert.deepEqual(await read(), first);
});

test("[N-03] new content does not fade in from the author's colours", async () => {
  const target = await newPage("/n03");
  await settle(target);
  const lightest = await target.evaluate(async () => {
    const card = document.createElement("div");
    card.className = "card";
    card.textContent = "New";
    document.body.append(card);
    let most = 0;
    for (let frame = 0; frame < 25; frame += 1) {
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
      const [red] = getComputedStyle(card).backgroundColor.match(/\d+/g).map(Number);
      most = Math.max(most, red);
    }
    return most;
  });
  assert.ok(lightest < 80, `the card was as light as ${lightest}`);
});

test("[N-03] transitions of anything but colours keep running", async () => {
  const target = await newPage("/n03");
  await settle(target);
  const midway = await target.evaluate(async () => {
    const card = document.querySelector(".card");
    card.style.width = "200px";
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    card.style.transition = "all 1s linear";
    card.classList.add("wide");
    const style = document.createElement("style");
    style.textContent = ".wide{width:600px !important}";
    document.head.append(style);
    await new Promise((done) => setTimeout(done, 500));
    return card.getBoundingClientRect().width;
  });
  assert.ok(midway > 230 && midway < 600, `width halfway is ${midway}`);
});

// ------------------------------------------------------------------ N-04
inlinePages["/n04"] = page(
  "#under{background:#fc0;height:200px}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}",
  '<div id="under"></div><iframe src="/n04-overlay"></iframe>',
);
inlinePages["/n04-overlay"] = `<!doctype html><title>Overlay</title><style>body{margin:0}
#toast{position:absolute;left:40px;top:300px;width:200px;height:60px;background:#fff;color:#111}</style>
<div id="toast">Saved</div>`;

test("[N-04] a transparent overlay frame does not cover the page", async () => {
  const target = await newPage("/n04");
  await settle(target);
  const overlay = target.frames().find((frame) => frame.url().endsWith("/n04-overlay"));
  await settle(overlay);
  assert.equal(
    await pixel(target, 400, 100),
    await colorOf(target, "#under", "backgroundColor"),
    "the page shows through",
  );
  const toast = await colorOf(overlay, "#toast", "backgroundColor");
  assert.ok(luminanceOf(toast) < 0.05, "the overlay's own content is themed");
  assert.ok(ratioOf(await colorOf(overlay, "#toast"), toast) >= 4.5);
});

inlinePages["/n04-white"] = page(
  "iframe{background:#fff;border:0;width:300px;height:100px;display:block}",
  '<iframe src="/n04-plain"></iframe>',
);
inlinePages["/n04-plain"] =
  '<!doctype html><title>Plain</title><p style="margin:0;color:#111">Plain text</p>';

test("[N-04] a frame drawn on its element's white background stays readable", async () => {
  const target = await newPage("/n04-white");
  await settle(target);
  const frame = target.frames().find((entry) => entry.url().endsWith("/n04-plain"));
  await settle(frame);
  const behind = await pixel(target, 250, 80);
  assert.ok(luminanceOf(behind) < 0.05, `behind the text is ${behind}`);
  assert.ok(ratioOf(await colorOf(frame, "p"), behind) >= 4.5);
  // Left alone, the frame gets the browser's white page back under its text.
  await setPreferences({}, { [HOST]: { policy: "auto", skipFrames: true } });
  await waitThemed(frame, false);
  await poll(
    () => pixel(target, 250, 80),
    (color) => ratioOf("rgb(17, 17, 17)", color) >= 4.5,
    { message: "an unthemed frame to be readable" },
  );
});

// ------------------------------------------------------------------ N-05
inlinePages["/n05"] = page(
  `:root{--hover:#fff}
   .named:hover{background:white;color:black}
   .custom:hover{background:var(--hover)}
   .fade{transition:background-color .2s}.fade:hover{background:var(--hover)}
   div{padding:8px}`,
  `<div class="named">Named</div><div class="custom"><span>Custom property</span></div>
   <div class="fade">Fades</div><p>Rest</p>
   <link rel="stylesheet" href="http://localhost:PORT/n05.css"><div class="remote">Remote</div>`,
);
inlinePages["/n05.css"] = ["text/css", ".remote:hover{background:#f5f5f5}"];

test("[N-05] what is highlighted on hover stays readable", async () => {
  const source = inlinePages["/n05"];
  inlinePages["/n05"] = source.replace("PORT", env.port);
  const target = await newPage("/n05");
  await settle(target);
  for (const [selector, text] of [
    [".named", ".named"],
    [".custom", ".custom span"],
    [".fade", ".fade"],
    [".remote", ".remote"],
  ]) {
    await target.hover(selector);
    const background = await poll(
      () => colorOf(target, selector, "backgroundColor"),
      (value) => alphaOf(value) === 1 && luminanceOf(value) < 0.1,
      { message: `${selector} to be highlighted in a mapped colour` },
    );
    assert.ok(ratioOf(await colorOf(target, text), background) >= 4.5, selector);
  }
  await target.hover("p");
  for (const selector of [".named", ".custom", ".fade", ".remote"]) {
    await poll(
      () => colorOf(target, selector, "backgroundColor"),
      (value) => alphaOf(value) === 0,
      { message: `${selector} to lose its highlight` },
    );
  }
});

// ------------------------------------------------------------------ N-06
const readable = async (target, selector, x, y) => {
  const behind = await pixel(target, x, y);
  const text = await colorOf(target, selector);
  assert.ok(ratioOf(text, behind) >= 4.5, `${selector}: ${text} on ${behind}`);
};

inlinePages["/n06-body"] = page(
  "body{background:linear-gradient(#fff,#e8eefc);min-height:100vh}",
  "<p>Text on the page</p>",
);
inlinePages["/n06-dark"] = page(
  "body{background:linear-gradient(#0f0c29,#24243e);color:#fff;min-height:100vh}",
  "<p>Already dark</p>",
);
inlinePages["/n06-oklch"] = page(
  "header{background:linear-gradient(oklch(0.98 0 0),oklch(0.95 0 0));height:100px}",
  "<header>Header</header>",
);

test("[N-06] text on a gradient page or an oklch() gradient is readable", async () => {
  const body = await newPage("/n06-body");
  await settle(body);
  await readable(body, "p", 700, 400);
  const header = await newPage("/n06-oklch");
  await settle(header);
  await readable(header, "header", 700, 50);
});

test("[N-06] a page with a dark gradient counts as already dark", async () => {
  const target = await newPage("/n06-dark");
  await holds(
    () => isThemed(target),
    (themed) => !themed,
    { message: "page left alone" },
  );
});

// ------------------------------------------------------------------ N-07
const LATE = ".card{background:#fff;color:#222}";
inlinePages["/n07-link"] = page(
  "",
  `<link rel="stylesheet" media="print" onload="setTimeout(() => (this.media = 'all'), 250)"
     href="data:text/css,${encodeURIComponent(LATE)}"><div class="card">Late link</div>`,
);
inlinePages["/n07-style"] = page(
  "",
  `<div class="card">Late style</div><script>
   window.addSheet = (css) => {
     const style = document.createElement("style");
     style.textContent = css;
     document.head.append(style);
   };</script>`,
);

test("[N-07] style sheets that arrive late are themed", async () => {
  const dark = (target) =>
    poll(
      () => colorOf(target, ".card", "backgroundColor"),
      (value) => alphaOf(value) === 1 && luminanceOf(value) < 0.05,
      { message: "late card to be themed" },
    );
  await dark(await newPage("/n07-link"));
  const target = await newPage("/n07-style");
  await settle(target);
  await target.evaluate((css) => window.addSheet(css), LATE);
  await dark(target);
  // The page's own background image counts from the moment it arrives.
  await target.evaluate(() =>
    window.addSheet("body{background-image:url(data:image/gif;base64,R0lGODlhAQABAAAAACw=)}"),
  );
  await poll(
    () => target.evaluate(() => document.documentElement.hasAttribute("data-nero-pageimage")),
    Boolean,
    { message: "page image to be noticed" },
  );
});

// ------------------------------------------------------------------ N-08
inlinePages["/n08"] = page(
  `.fill{background:#fff;-webkit-text-fill-color:#222}
   .clip{background:linear-gradient(90deg,#06f,#f06);-webkit-background-clip:text;-webkit-text-fill-color:transparent}`,
  '<p class="fill">Filled</p><h1 class="clip">Gradient</h1>',
);

test("[N-08] text drawn with -webkit-text-fill-color is themed", async () => {
  const target = await newPage("/n08");
  await settle(target);
  const fill = await colorOf(target, ".fill", "webkitTextFillColor");
  assert.ok(ratioOf(fill, await colorOf(target, ".fill", "backgroundColor")) >= 4.5, fill);
  assert.equal(alphaOf(await colorOf(target, ".clip", "webkitTextFillColor")), 0);
});

// ------------------------------------------------------------------ N-09
inlinePages["/n09-feed"] = [
  "application/xml",
  '<?xml version="1.0"?><rss><channel><title>Feed</title></channel></rss>',
];
inlinePages["/n09-svg"] = [
  "image/svg+xml",
  '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="#fff"/></svg>',
];

inlinePages["/n09-mixed"] = page(
  "",
  `<div id="host"></div><p>After</p><script>
   document.getElementById("host").append(document.createElementNS(null, "item"));</script>`,
);

test("[N-09] XML documents and foreign elements cause no errors", async () => {
  for (const path of ["/n09-feed", "/n09-svg", "/n09-mixed"]) {
    const target = await newPage(path);
    await holds(
      () => env.errors.filter((message) => !message.includes("404")),
      (errors) => errors.length === 0,
      { duration: 700, message: `no errors on ${path}` },
    );
    if (path === "/n09-svg") {
      assert.equal(await target.evaluate(() => document.querySelectorAll("[data-nero]").length), 0);
    }
    if (path === "/n09-mixed") {
      assert.ok(luminanceOf(await colorOf(target, "p")) > 0.4, "the rest of the page is themed");
    }
  }
});
