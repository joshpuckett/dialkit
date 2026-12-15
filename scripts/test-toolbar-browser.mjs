// Run npm run build, then node scripts/build-toolbar-fixtures.mjs.
// Serve .toolbar-fixtures on port 3011, or set DIALKIT_FIXTURE_URL.
// DIALKIT_PLAYWRIGHT can point to an existing Playwright installation.
//
// Drives the version lifecycle by keyboard in every adapter. Since 2.3 the two
// surfaces differ: a panel shows the version gallery (New version and one
// thumbnail per version), the timeline dock keeps the Versions menu.
import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.DIALKIT_PLAYWRIGHT || "playwright"
);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const base = process.env.DIALKIT_FIXTURE_URL || "http://127.0.0.1:3011";

// Polls until probe() returns the expected value, then asserts it.
async function settles(probe, expected, message) {
  const deadline = Date.now() + 10_000;
  let actual = await probe();
  while (actual !== expected && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    actual = await probe();
  }
  assert.equal(actual, expected, message);
}

// A panel's version gallery. Saving flies a capture of the page into the new
// thumbnail, and picking a thumbnail first recaptures the version being left,
// so both finish a moment after the key press.
function galleryVersions(page) {
  const create = page.getByRole("button", { name: "New version", exact: true });
  const strip = page.getByRole("listbox", { name: "Versions", exact: true });
  const thumb = (name) => strip.getByRole("option", { name, exact: true });
  const isCurrent = (name) =>
    settles(
      () => thumb(name).getAttribute("aria-selected"),
      "true",
      `${name} is the selected version`,
    );
  return {
    control: create,
    async create(name) {
      await create.press("Enter");
      await isCurrent(name);
      // New version is disabled until the capture has landed.
      await settles(() => create.isEnabled(), true, "New version is enabled");
    },
    async select(name) {
      await thumb(name).press("Enter");
      await isCurrent(name);
    },
    async remove(...names) {
      for (const name of names) {
        await strip
          .getByRole("button", { name: `Delete ${name}`, exact: true })
          .press("Enter");
        await settles(() => thumb(name).count(), 0, `${name} is deleted`);
      }
    },
    isCurrent,
  };
}

// The timeline dock's Versions menu. The trigger shows the current version.
function menuVersions(page) {
  const trigger = page.getByRole("button", { name: "Versions", exact: true });
  const open = async () => {
    await trigger.press("ArrowDown");
    await page.getByRole("menu").waitFor();
  };
  const item = (role, name) => page.getByRole(role, { name, exact: true });
  const isCurrent = async (name) =>
    assert.equal((await trigger.innerText()).trim(), name);
  // Deleting leaves the menu open, so the next New version needs no reopening.
  let leftOpen = false;
  return {
    control: trigger,
    trigger,
    open,
    async create(name) {
      if (leftOpen)
        assert.equal(await trigger.getAttribute("aria-expanded"), "true");
      else await open();
      leftOpen = false;
      await item("menuitem", "New version").press("Enter");
      await isCurrent(name);
    },
    async select(name) {
      await open();
      await item("menuitemradio", name).press("Enter");
      await isCurrent(name);
    },
    async remove(...names) {
      await open();
      for (const name of names)
        await item("menuitem", `Delete ${name}`).press("Enter");
      leftOpen = true;
    },
    isCurrent,
  };
}

try {
  for (const framework of ["react", "solid", "vue", "svelte", "lit", "vanilla"]) {
    for (const kind of ["", "-timeline"]) {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${base}/${framework}${kind}.html`);
      const versions = kind ? menuVersions(page) : galleryVersions(page);
      await versions.control.waitFor();
      assert.equal(await versions.control.isEnabled(), true);
      assert.equal(
        await page
          .getByRole("button", { name: "Add preset", exact: true })
          .count(),
        0,
      );
      await versions.create("V2");
      if (kind)
        assert.equal(
          await versions.trigger.getAttribute("aria-expanded"),
          "false",
        );
      if (!kind) {
        const title = page.getByRole("textbox", { name: "Title", exact: true });
        await title.fill("Saved");
        await versions.select("V1");
        assert.equal(await title.inputValue(), "Original");
        await versions.select("V2");
        assert.equal(await title.inputValue(), "Saved");
      }
      await versions.create("V3");
      await versions.remove("V2");
      // Names count up from the versions that remain.
      await versions.create("V4");
      await versions.remove("V3", "V4");
      assert.equal(await versions.control.isEnabled(), true);
      await versions.create("V2");
      if (kind) {
        // Escape closes the menu and hands focus back to its trigger.
        await versions.open();
        await page
          .getByRole("menuitemradio", { name: "V2", exact: true })
          .press("Escape");
        assert.equal(
          await versions.trigger.getAttribute("aria-expanded"),
          "false",
        );
        assert.equal(
          await versions.trigger.evaluate((el) => el === document.activeElement),
          true,
        );
      }
      assert.deepEqual(errors, []);
      await page.close();
      console.log(
        `${framework}${kind}: version lifecycle and keyboard checks passed`,
      );
    }
  }
} finally {
  await browser.close();
}
