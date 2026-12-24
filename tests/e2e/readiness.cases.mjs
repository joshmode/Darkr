// Cases for the launch readiness review (December 2026).
import {
  assert,
  colorOf,
  env,
  inlinePages,
  newPage,
  poll,
  ratioOf,
  setPreferences,
  settle,
  test,
} from "./harness.mjs";

const page = (css, body) =>
  `<!doctype html><meta charset="utf-8"><title>Fixture</title><style>
body{background:#fff;color:#222;font:16px system-ui;margin:0}${css}</style><body>${body}`;

const sepia = {
  defaults: {
    mode: "sepia",
    darkBackground: 12,
    darkContrast: 62,
    sepiaIntensity: 58,
    grayscaleIntensity: 100,
    warmth: 35,
  },
};

const hoverContrast = async (target, selector, surface) => {
  await target.hover(selector);
  await new Promise((done) => setTimeout(done, 400));
  return ratioOf(
    await colorOf(target, selector),
    await colorOf(target, surface, "backgroundColor"),
  );
};

// A general `a:hover` that the page's own menu rule outranks on equal terms.
inlinePages["/hover-menu"] = page(
  `a{color:#006dad} a:hover{color:#004d7a}
   .menu{background:#3775a9;padding:12px} .menu a{color:#fff}
   .button{display:inline-block;padding:8px;background:#eee;color:#006dad;transition:color .2s}
   .dark-button{background:#22435c;color:#fff}`,
  `<div class="menu" id="menu"><a href="#" id="item">Help for this project</a></div>
   <p id="prose">Some <a href="#" id="plain">ordinary link</a>.</p>`,
);

for (const mode of ["sepia", "warm"]) {
  test(`[G-1] hover text stays readable in ${mode} when a general hover rule would win`, async () => {
    await setPreferences({ defaults: { ...sepia.defaults, mode } });
    const target = await newPage("/hover-menu");
    await settle(target);
    const ratio = await hoverContrast(target, "#item", "#menu");
    assert.ok(ratio >= 4.5, `menu link contrast on hover was ${ratio.toFixed(2)}`);
    // An ordinary link still takes its hover colour.
    const before = await colorOf(target, "#plain");
    await target.hover("#plain");
    await poll(
      () => colorOf(target, "#plain"),
      (now) => now !== before,
      { message: "plain link to change on hover" },
    );
  });
}

// Nested rules and shadow roots.
inlinePages["/hover-nested"] = page(
  `.card{padding:12px;background:#f4f4f4; & a{color:#006dad; &:hover{color:#b00020}}}`,
  `<div class="card"><a href="#" id="nested">Nested link</a></div>
   <div id="host"></div>
   <script>
     const root = document.getElementById("host").attachShadow({ mode: "open" });
     root.innerHTML = "<style>button{background:#fff;color:#222;border:0} button:hover{background:#ffe08a}</style><button id='b'>Shadow button</button>";
   </script>`,
);

test("[G-8] nested hover rules and hover rules inside shadow roots are mapped", async () => {
  await setPreferences({ defaults: { ...sepia.defaults, mode: "dark" } });
  const target = await newPage("/hover-nested");
  await settle(target);
  const resting = await colorOf(target, "#nested");
  await target.hover("#nested");
  await poll(
    () => colorOf(target, "#nested"),
    (now) => now !== resting && now !== "rgb(176, 0, 32)",
    { message: "nested link to take a mapped hover colour" },
  );
  const background = () =>
    target.evaluate(
      () =>
        getComputedStyle(document.getElementById("host").shadowRoot.getElementById("b"))
          .backgroundColor,
    );
  await new Promise((done) => setTimeout(done, 700));
  const shadowResting = await background();
  await target.hover("#b");
  await poll(background, (now) => now !== shadowResting && now !== "rgb(255, 224, 138)", {
    message: "shadow button to take a mapped hover background",
  });
});

// A page with its own dark styles for the system's dark appearance.
inlinePages["/own-dark"] = page(
  `@media (prefers-color-scheme: dark){body{background:#111;color:#eee}}
   .card{background:#f4f4f4;color:#222;padding:8px}
   @media (prefers-color-scheme: dark){.card{background:#1c1c1c;color:#ddd}}`,
  `<div class="card" id="card">Card</div>`,
);

test("[G-2] a page is themed again when the system turns light, and left alone when dark", async () => {
  const target = await newPage();
  await target.emulateMedia({ colorScheme: "dark" });
  await target.goto(`${env.origin}/own-dark`);
  const background = () => colorOf(target, "body", "backgroundColor");
  await poll(background, (now) => now === "rgb(17, 17, 17)", { message: "own dark page" });
  await target.emulateMedia({ colorScheme: "light" });
  await poll(background, (now) => now !== "rgb(255, 255, 255)" && now !== "rgb(17, 17, 17)", {
    message: "Nero to theme the now light page",
  });
  await target.emulateMedia({ colorScheme: "dark" });
  await poll(background, (now) => now === "rgb(17, 17, 17)", {
    message: "Nero to leave the dark page again",
  });
});

// A dark <body> that only shows behind the header of a light page.
for (const [name, meta] of [
  ["dark-body", ""],
  ["dark-body-meta", '<meta name="theme-color" content="#264323">'],
]) {
  inlinePages[`/${name}`] = `<!doctype html><meta charset="utf-8">${meta}<title>Light</title><style>
html{color-scheme:light}body{margin:0;background:#264323;color:#000}
header{height:90px;color:#fff}main{background:#f9f7ec;min-height:100vh;padding:20px}</style>
<body><header>Header</header><main id="main">Light content</main>`;

  test(`[G-3] a light page with a dark body is themed (${name})`, async () => {
    const target = await newPage(`/${name}`);
    await settle(target);
    await poll(
      () => colorOf(target, "#main", "backgroundColor"),
      (now) => now !== "rgb(249, 247, 236)",
      { message: "content to be themed" },
    );
  });
}

// A dark page that says so only through its theme colour is still left alone.
inlinePages["/dark-meta"] = `<!doctype html><meta charset="utf-8">
<meta name="theme-color" content="#111111"><title>Dark</title><style>
body{margin:0;background:#111}main{color:#ddd;padding:20px}</style>
<body><main id="main">Dark content</main>`;

test("[G-3] a dark page is still recognised by its theme colour", async () => {
  const target = await newPage("/dark-meta");
  await new Promise((done) => setTimeout(done, 1200));
  assert.equal(await colorOf(target, "body", "backgroundColor"), "rgb(17, 17, 17)");
});

// An app that fills a dark <body> with light content after it has loaded.
inlinePages["/late-content"] = `<!doctype html><meta charset="utf-8">
<meta name="theme-color" content="#264323"><title>App</title><style>
body{margin:0;background:#264323;color:#000}
main{background:#f9f7ec;min-height:100vh;padding:20px}</style><body><script>
addEventListener("load", () => setTimeout(() => {
  document.body.innerHTML = '<main id="main">Light content</main>';
}, 400));
</script>`;

test("[G-3] a page judged while empty is looked at again once it fills in", async () => {
  const target = await newPage("/late-content");
  await poll(() => target.evaluate(() => Boolean(document.getElementById("main"))), Boolean, {
    message: "content",
  });
  await poll(
    () => colorOf(target, "#main", "backgroundColor"),
    (now) => now !== "rgb(249, 247, 236)",
    { timeout: 8000, message: "late content to be themed" },
  );
});

inlinePages["/pinned"] = page(
  "",
  `<p id="pinned" style="color:#222 !important">Pinned dark text <b id="child">bold</b>
   <a href="#" id="link">link</a></p>
   <div style="background:#fff !important"><span id="kept" style="color:#222 !important">on its own white</span></div>`,
);

test("[G-6] an inline !important colour that stops reading is painted over", async () => {
  await setPreferences({ defaults: { ...sepia.defaults, mode: "dark" } });
  const target = await newPage("/pinned");
  await settle(target);
  const fill = (selector) => colorOf(target, selector, "webkitTextFillColor");
  const behind = () => colorOf(target, "body", "backgroundColor");
  await poll(
    async () => ratioOf(await fill("#pinned"), await behind()),
    (ratio) => ratio >= 4.5,
    { message: "pinned text to read" },
  );
  assert.ok(ratioOf(await fill("#child"), await behind()) >= 4.5, "child text reads");
  assert.ok(ratioOf(await fill("#link"), await behind()) >= 4.5, "link reads");
  // On a background that stayed white it already reads, so it is left alone.
  assert.equal(await fill("#kept"), "rgb(34, 34, 34)");
});

inlinePages["/copy"] = page("", `<p id="text">Copied words keep the page's colours</p>`);

test("[G-4] copied text carries the page's colours, not Nero's", async () => {
  await env.context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const target = await newPage("/copy");
  await settle(target);
  const themed = await colorOf(target, "body", "backgroundColor");
  await target.locator("#text").selectText();
  await target.keyboard.press("ControlOrMeta+c");
  const html = await target.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return (await item.getType("text/html")).text();
  });
  assert.match(html, /color: rgb\(34, 34, 34\)/);
  // And the page is themed again straight away.
  await poll(
    () => colorOf(target, "body", "backgroundColor"),
    (now) => now === themed,
    { message: "theme to return" },
  );
});

inlinePages["/bs-theme"] = `<!doctype html><meta charset="utf-8"><title>Switch</title><style>
body{margin:0;background:#fff;color:#111}
[data-bs-theme=dark] body{background:#161616;color:#eee}</style><body><p>Switches its own theme</p>`;

test("[G-5] a page switching its own theme with data-bs-theme is noticed", async () => {
  const target = await newPage("/bs-theme");
  await settle(target);
  await target.evaluate(() => document.documentElement.setAttribute("data-bs-theme", "dark"));
  await poll(
    () => colorOf(target, "body", "backgroundColor"),
    (now) => now === "rgb(22, 22, 22)",
    { message: "Nero to stand aside for the page's dark theme" },
  );
});

inlinePages["/fight"] = page(
  "",
  `<p>Removes whatever marks its root</p><script>
   window.removals = 0;
   new MutationObserver(() => {
     if (document.documentElement.hasAttribute("data-nero")) {
       window.removals += 1;
       document.documentElement.removeAttribute("data-nero");
     }
   }).observe(document.documentElement, { attributes: true });
   </script>`,
);

test("[G-7] a page that keeps removing the root mark cannot freeze the tab", async () => {
  const target = await newPage("/fight", { waitUntil: "commit" });
  const answered = await Promise.race([
    new Promise((done) => setTimeout(done, 2000)).then(() =>
      target.evaluate(() => window.removals),
    ),
    new Promise((done) => setTimeout(done, 8000, "frozen")),
  ]);
  assert.notEqual(answered, "frozen");
  assert.ok(answered < 100, `the page and Nero traded turns ${answered} times`);
});

test("[U-6/7/8] settings keep focus, show embedded-document rules and undo one removal", async () => {
  await setPreferences(
    {},
    {
      "example.com": { policy: "allow", skipFrames: true },
      "example.org": { policy: "block" },
    },
  );
  const target = await newPage();
  await target.goto(`chrome-extension://${env.extensionId}/options.html`);
  const row = target.locator('.site-row[data-host="example.com"]');
  await row.locator('[data-control="subdomains"]').focus();
  await target.keyboard.press("Space");
  await poll(
    () => target.evaluate(() => document.activeElement?.dataset.control),
    (control) => control === "subdomains",
    { message: "focus to stay on the checkbox" },
  );
  // Just above the phone layout, a row with every control still fits.
  await target.setViewportSize({ width: 660, height: 800 });
  const overflow = () =>
    target.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
  assert.equal(await overflow(), 0);
  const frames = row.locator('[data-control="frames"]');
  assert.equal(await frames.isChecked(), true);
  await frames.uncheck();
  await poll(
    () => row.locator('[data-control="frames"]').count(),
    (count) => count === 0,
    { message: "the embedded-documents rule to be cleared" },
  );
  await row.locator('[data-control="remove"]').click();
  await poll(
    () => target.locator(".site-row").count(),
    (count) => count === 1,
    {
      message: "rule removed",
    },
  );
  // A change made elsewhere in the meantime survives the undo.
  await setPreferences({}, { "example.net": { policy: "allow" } });
  await target.locator("#undo-button").click();
  await poll(
    () => target.locator(".site-row").count(),
    (count) => count === 3,
    {
      message: "removed rule restored next to the new one",
    },
  );
});

// Many small elements that set their own dark text, as GitLab's project list does.
inlinePages["/late-list"] = page(
  ".name{color:#18171d}.row{height:24px;overflow:hidden;white-space:nowrap}",
  `<div id="list"></div>`,
);

test("[G-9] a burst of late content is themed in view within its first frame", async () => {
  await setPreferences({ defaults: { ...sepia.defaults, mode: "dark" } });
  const target = await newPage("/late-list");
  await settle(target);
  // Read at the start of the second frame: after Nero's first batch, before its next.
  const unread = await target.evaluate(
    () =>
      new Promise((done) => {
        const row = `<div class="row">${'<b class="name">item </b>'.repeat(10)}</div>`;
        document.querySelector("#list").innerHTML = row.repeat(60);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const visible = [...document.querySelectorAll(".name")].filter(
              (name) => name.getBoundingClientRect().top < innerHeight,
            );
            done(
              visible.filter((name) => getComputedStyle(name).color === "rgb(24, 23, 29)").length,
            );
          }),
        );
      }),
  );
  assert.equal(unread, 0, "names in view still in the page's dark text");
});
