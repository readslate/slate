const rows = Array.from({ length: 50 }, (_, i) => ({
  id: String(i),
  title: "Article " + i,
  url: "https://example.test/" + i,
  archived: false,
  createdAt: new Date().toISOString(),
  site: "example.test",
  excerpt: "An excerpt. ".repeat(40),
  readingTime: 5,
}));
const paragraph =
  "A paragraph of sample prose for testing the width of the reading column. ".repeat(4);
const article20Html =
  `<p data-text-block="0">${paragraph}</p>` +
  `<ul><li data-text-block="1"><strong>😀é</strong><br>` +
  `<a href="https://example.test">repeat</a>` +
  `<p data-text-block="2">${paragraph}</p></li></ul>` +
  Array.from({ length: 57 }, (_, i) => `<p data-text-block="${i + 3}">${paragraph}</p>`).join("") +
  `<pre data-text-block="code"><code>${"long_expression".repeat(60)}</code></pre>`;
const article1Html =
  `<p data-text-block="0"><strong>😀é</strong><br>${paragraph}</p>` +
  article20Html.slice(article20Html.indexOf("</p>") + 4);
const article1Exact = "😀é" + paragraph;
const legacyExact = "Legacy text";
const article19Html =
  `<h2 data-text-block="start">Setup</h2>` +
  Array.from({ length: 60 }, (_, i) => `<p data-text-block="p${i}">${paragraph}</p>`).join("") +
  `<blockquote><h3 data-text-block="end"><em>Setup</em></h3></blockquote>`;
const articleHtml = (id) => {
  if (id === "1") return article1Html;
  if (id === "6" || id === "20") return article20Html;
  if (id === "7") return "<p>Legacy text</p>".repeat(100);
  if (id === "19") return article19Html;
  if (id === "21" || id === "8") return "<p>Legacy text</p>";
  return `<p data-text-block="0">${paragraph}</p>`;
};
const originals = new Map(
  rows.map((row) => [
    row.id,
    {
      title: row.title,
      authors: row.id === "21" ? ["Ada", "Lin"] : [],
      site: row.id === "21" ? "Journal" : row.site,
      publishedAt: row.id === "21" ? "2026-01-01T12:00:00Z" : null,
    },
  ]),
);
const metadataEdits = new Map();
const normalizeText = (value) => value.trim().replace(/\s+/g, " ");
const metadataState = (id) => {
  const parsed = originals.get(id);
  const edits = metadataEdits.get(id) ?? {};
  return {
    title: edits.title ?? parsed.title,
    authors: edits.author !== undefined ? (edits.author ? [edits.author] : []) : parsed.authors,
    site: edits.site !== undefined ? edits.site : parsed.site,
    publishedAt: edits.date !== undefined ? edits.date || null : parsed.publishedAt,
    hasMetadataEdits: Object.keys(edits).length > 0,
  };
};
const effectiveRow = (row) => {
  const metadata = metadataState(row.id);
  return { ...row, title: metadata.title, site: metadata.site };
};
const articleDto = (id) => {
  const row = rows.find((row) => row.id === id);
  if (!row || row.id === "24") throw "Article not found";
  const metadata = metadataState(row.id);
  return {
    ...effectiveRow(row),
    authors: metadata.authors,
    description: row.id === "21" ? "A source subtitle." : "",
    publisher: row.id === "21" ? "Journal" : "",
    publishedAt: metadata.publishedAt,
    hasMetadataEdits: metadata.hasMetadataEdits,
    highlightCount: row.id === "21" ? 2 : 0,
    readingTimeSeconds: 300,
    progress: savedProgress.get(row.id) ?? null,
    contentHtml: articleHtml(row.id),
  };
};
let savedHighlight;
let savedParagraphHighlight;
let savedLegacyHighlight;
let failSave = true;
let failNote = true;
let failDelete = true;
let failArchive = true;
let failArticleDelete = true;
let failSearch = true;
let resolveSlowSearch;
let resolveSidebarHighlights;
let listState = "error";
const savedProgress = new Map();
let fullscreen = false;
window.isTauri = true;
window.__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: "main" } },
  invoke: async (cmd, args) => {
    if (cmd === "plugin:app|version") return "1.2.3";
    if (cmd === "plugin:window|is_fullscreen") return fullscreen;
    if (cmd === "plugin:window|set_fullscreen") {
      fullscreen = args.value;
      return;
    }
    if (cmd === "search_articles") {
      if (args.query === "slow")
        return new Promise((resolve) => {
          resolveSlowSearch = resolve;
        });
      if (args.query === "retry" && failSearch) {
        failSearch = false;
        throw "Search failed";
      }
      if (args.query === "phrase" || args.query === "retry")
        return rows.filter((row) => ["1", "3"].includes(row.id)).map(effectiveRow);
      const query = normalizeText(args.query).toLowerCase();
      return rows
        .filter((row) => {
          const metadata = metadataState(row.id);
          return normalizeText(
            [metadata.title, metadata.site, metadata.authors.join(", ")].join(" "),
          )
            .toLowerCase()
            .includes(query);
        })
        .map(effectiveRow);
    }
    if (cmd === "list_articles") {
      if (listState === "error") throw "Library unavailable";
      return listState === "empty"
        ? []
        : rows.filter((row) => row.archived === args.archived).map(effectiveRow);
    }
    if (cmd === "set_article_archived") {
      if (failArchive) {
        failArchive = false;
        throw "Archive failed";
      }
      rows.find((row) => row.id === args.articleId).archived = args.archived;
      return;
    }
    if (cmd === "delete_article") {
      if (failArticleDelete) {
        failArticleDelete = false;
        throw "Delete failed";
      }
      rows.splice(
        rows.findIndex((row) => row.id === args.articleId),
        1,
      );
      return;
    }
    if (cmd === "save_article") {
      if (args.url !== "https://example.test/20") throw "Unexpected URL";
      listState = "loaded";
      return rows[20];
    }
    if (cmd === "list_highlights") {
      if (args.articleId === "1") return savedParagraphHighlight ? [savedParagraphHighlight] : [];
      if (args.articleId === "19")
        return new Promise((resolve) => {
          resolveSidebarHighlights = resolve;
        });
      if (args.articleId === "21") return savedLegacyHighlight ? [savedLegacyHighlight] : [];
      return savedHighlight && args.articleId === "20" ? [savedHighlight] : [];
    }
    if (cmd === "create_highlight") {
      const { articleId, startOffset, endOffset, exact } = args;
      if (articleId === "1") {
        if (startOffset !== 0 || endOffset !== article1Exact.length || exact !== article1Exact)
          throw "Unexpected paragraph anchor " + JSON.stringify(args);
        if (savedParagraphHighlight) throw "Duplicate paragraph request";
        savedParagraphHighlight = {
          id: "paragraph-mark",
          startOffset,
          endOffset,
          exact,
          prefix: "",
          suffix: "",
          selectedText: exact,
          note: null,
          resolved: true,
        };
        return savedParagraphHighlight;
      }
      if (articleId === "21") {
        if (startOffset !== 0 || endOffset !== legacyExact.length || exact !== legacyExact)
          throw "Unexpected legacy anchor " + JSON.stringify(args);
        savedLegacyHighlight = {
          id: "legacy-mark",
          startOffset,
          endOffset,
          exact,
          prefix: "",
          suffix: "",
          selectedText: exact,
          note: null,
          resolved: true,
        };
        return savedLegacyHighlight;
      }
      const expectedStart = paragraph.length + "😀é".length;
      const expectedEnd = expectedStart + "repeat".length + 1;
      const expectedExact = "repeat" + paragraph.charAt(0);
      if (
        articleId !== "20" ||
        startOffset !== expectedStart ||
        endOffset !== expectedEnd ||
        exact !== expectedExact
      )
        throw "Unexpected anchor " + JSON.stringify(args);
      if (failSave) {
        failSave = false;
        throw "Please retry";
      }
      savedHighlight = {
        id: "mark",
        startOffset,
        endOffset,
        exact,
        prefix: "",
        suffix: "",
        selectedText: exact,
        note: null,
        resolved: true,
      };
      return savedHighlight;
    }
    if (cmd === "update_highlight_note") {
      if (args.articleId !== "20" || args.highlightId !== "mark" || !savedHighlight)
        throw "Highlight not found";
      if (failNote) {
        failNote = false;
        throw "Could not save note.";
      }
      const note = (args.note ?? "").trim();
      savedHighlight.note = note || null;
      return savedHighlight.note;
    }
    if (cmd === "delete_highlight") {
      if (args.articleId === "19" && args.highlightId === "first-quote") return;
      if (args.highlightId !== "mark" || args.articleId !== "20") throw "Unexpected deletion";
      if (failDelete) {
        failDelete = false;
        throw "Could not delete. Try again.";
      }
      savedHighlight = null;
      return;
    }
    if (cmd === "save_reading_progress") {
      savedProgress.set(args.articleId, args.progress);
      return;
    }
    if (cmd === "get_article") return articleDto(args.id);
    if (cmd === "update_article_metadata") {
      const row = rows.find((row) => row.id === args.articleId);
      const parsed = originals.get(args.articleId);
      if (!row || row.id === "24" || !parsed) throw "Article not found";
      const title = normalizeText(args.details.title);
      if (!title) throw "Title is required";
      const author = normalizeText(args.details.author);
      const siteName = normalizeText(args.details.siteName);
      const publishedAt = args.details.publishedAt.trim();
      if (publishedAt && !/^\d{4}-\d{2}-\d{2}$/.test(publishedAt))
        throw "Enter a valid published date";
      const parsedAuthor = parsed.authors.join(", ");
      const parsedDate = parsed.publishedAt ? parsed.publishedAt.slice(0, 10) : "";
      const edits = {};
      if (title !== parsed.title) edits.title = title;
      if (author !== parsedAuthor) edits.author = author;
      if (siteName !== parsed.site) edits.site = siteName;
      if (publishedAt !== parsedDate) edits.date = publishedAt;
      if (Object.keys(edits).length) metadataEdits.set(row.id, edits);
      else metadataEdits.delete(row.id);
      return articleDto(row.id);
    }
    if (cmd === "reset_article_metadata") {
      if (!rows.some((row) => row.id === args.articleId) || args.articleId === "24")
        throw "Article not found";
      metadataEdits.delete(args.articleId);
      return articleDto(args.articleId);
    }
  },
};
(async () => {
  const find = (selector) => document.querySelector(selector);
  const frame = () => new Promise(requestAnimationFrame);
  const wait = async (predicate) => {
    const deadline = performance.now() + 4000;
    while (!predicate()) {
      if (performance.now() > deadline)
        throw Error("Timed out waiting for " + predicate.toString() + " at " + innerWidth);
      await frame();
    }
  };
  const check = (ok, message) => {
    if (!ok) throw Error(message);
  };
  const link = (id) => find('[data-article-id="' + id + '"]');
  const visible = (element) => !!element.getClientRects().length;
  const button = (text) =>
    [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
  const back = () => find('.reader-toolbar button[aria-label^="Back to "]');
  const sidebarToggle = (name) => find('[data-sidebar-toggle="' + name + '"]');
  const press = (key, options = {}) =>
    (document.activeElement || document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }),
    );
  const addShortcut = (options = {}) => press("k", { ctrlKey: true, ...options });
  const settingsShortcut = (options = {}) => press(",", { ctrlKey: true, ...options });
  const themeShortcut = (options = {}) => press("D", { altKey: true, shiftKey: true, ...options });
  const darkTheme = () => document.documentElement.classList.contains("dark");
  const urlField = () => find('[role="dialog"][aria-label="Add article"] input[type=url]');
  const openAddWithShortcut = async () => {
    check(!addShortcut(), "Ctrl+K prevents the default key action");
    await wait(() => urlField());
    check(
      document.activeElement === urlField(),
      "Add article focuses the URL from " + location.pathname,
    );
  };
  const typeIn = (field, text) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const wide = innerWidth >= 960;
  await wait(() => button("Retry"));
  if (location.pathname !== "/") {
    await wait(() => find("article pre"));
    back().click();
    await wait(() => location.pathname === "/" && !back());
  }
  const pane = find(".library-pane");
  const rail = find(".app-rail");
  const libraryLink = rail.querySelector('a[aria-label="Library"]');
  const railAdd = rail.querySelector('button[aria-label="Add article"]');
  const themeButton = rail.querySelector(".theme-toggle");
  const initialTheme = darkTheme();
  if (localStorage.getItem("theme") === null) {
    check(
      initialTheme === matchMedia("(prefers-color-scheme: dark)").matches,
      "A new install follows the system theme",
    );
  }
  check(
    themeButton.getAttribute("aria-keyshortcuts") === "Alt+Shift+D" &&
      themeButton.title.includes("Alt+Shift+D"),
    "The theme button advertises Alt+Shift+D",
  );
  check(themeShortcut({ ctrlKey: true }), "A chord with extra modifiers is left alone");
  themeShortcut({ repeat: true });
  await frame();
  check(darkTheme() === initialTheme, "Modified and held chords leave the theme alone");
  window.webkit.messageHandlers.key.postMessage("Alt+Shift+D");
  await wait(() => darkTheme() !== initialTheme);
  check(
    localStorage.getItem("theme") === (initialTheme ? "light" : "dark"),
    "Alt+Shift+D persists the theme",
  );
  themeButton.click();
  await wait(() => darkTheme() === initialTheme);
  const settingsButton = rail.querySelector('button[aria-label="Settings"]');
  const settingsDialog = () =>
    [...document.querySelectorAll("dialog[open]")].find((dialog) =>
      dialog.classList.contains("settings-dialog"),
    );
  const shortcutHelp = () =>
    [...document.querySelectorAll("dialog[open]")].find((dialog) =>
      dialog.textContent.includes("Keyboard shortcuts"),
    );
  const settingsSection = (name) =>
    [...settingsDialog().querySelectorAll(".settings-nav button")].find(
      (item) => item.textContent.trim() === name,
    );
  const themeOption = (value) =>
    settingsDialog().querySelector(`input[type="radio"][value="${value}"]`);
  check(
    settingsButton?.title.includes("Ctrl+,") && settingsButton.getAttribute("aria-keyshortcuts"),
    "Settings advertises Ctrl+,",
  );
  check(
    rail.lastElementChild?.classList.contains("rail-footer") &&
      rail.lastElementChild.lastElementChild === settingsButton,
    "Settings is the bottommost sidebar control",
  );
  settingsButton.focus();
  settingsButton.click();
  await wait(() => settingsDialog());
  const dialog = settingsDialog();
  check(
    dialog.querySelector('[aria-current="page"]')?.textContent.trim() === "Appearance" &&
      document.activeElement === dialog.querySelector('[aria-current="page"]'),
    "Settings opens on Appearance with its section focused",
  );
  check(
    dialog.getBoundingClientRect().left >= 0 && dialog.getBoundingClientRect().right <= innerWidth,
    "Settings fits inside the window",
  );
  check(
    [...dialog.querySelectorAll(".settings-nav button")]
      .map((item) => item.textContent.trim())
      .join(",") === "Appearance,Keyboard,About",
    "Settings lists Appearance, Keyboard, and About",
  );
  const settingsHeight = dialog.getBoundingClientRect().height;
  addShortcut();
  await frame();
  check(!urlField(), "Background shortcuts do not open dialogs over Settings");
  themeOption("light").click();
  await wait(() => !darkTheme() && localStorage.getItem("theme") === "light");
  check(themeButton.textContent.includes("Dark mode"), "Theme controls stay synchronized");
  themeOption("dark").click();
  await wait(() => darkTheme() && localStorage.getItem("theme") === "dark");
  themeOption("system").click();
  await wait(
    () =>
      localStorage.getItem("theme") === "system" &&
      darkTheme() === matchMedia("(prefers-color-scheme: dark)").matches,
  );
  themeOption(initialTheme ? "dark" : "light").click();
  await wait(
    () =>
      darkTheme() === initialTheme &&
      localStorage.getItem("theme") === (initialTheme ? "dark" : "light"),
  );
  settingsSection("Keyboard").click();
  await wait(() => dialog.querySelector('input[type="checkbox"]'));
  check(
    Math.abs(dialog.getBoundingClientRect().height - settingsHeight) < 1,
    "Settings keeps a stable height across sections",
  );
  const singleKeyToggle = dialog.querySelector('input[type="checkbox"]');
  check(
    singleKeyToggle.checked && localStorage.getItem("singleKeyShortcuts") !== "false",
    "Single-key shortcuts are enabled by default",
  );
  const viewShortcuts = [...dialog.querySelectorAll("button")].find(
    (item) => item.textContent.trim() === "View shortcuts",
  );
  viewShortcuts.focus();
  viewShortcuts.click();
  await wait(() => shortcutHelp());
  check(
    settingsDialog() && shortcutHelp().textContent.includes("Ctrl+K"),
    "View shortcuts opens the shortcut reference over Settings",
  );
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !shortcutHelp());
  check(
    settingsDialog() && document.activeElement === viewShortcuts,
    "Closing the shortcut reference returns to Settings",
  );
  singleKeyToggle.click();
  await wait(
    () => !singleKeyToggle.checked && localStorage.getItem("singleKeyShortcuts") === "false",
  );
  check(
    rail.querySelector('button[aria-label="Search articles"]').title === "Search articles" &&
      !rail.querySelector('button[aria-label="Search articles"]').hasAttribute("aria-keyshortcuts"),
    "Disabling single-key shortcuts stops advertising /",
  );
  settingsSection("About").click();
  await wait(() => dialog.textContent.includes("Version 1.2.3"));
  check(
    Math.abs(dialog.getBoundingClientRect().height - settingsHeight) < 1,
    "Settings keeps the same height on About",
  );
  const aboutLinks = [...dialog.querySelectorAll(".settings-links a")].map((link) => link.href);
  check(
    aboutLinks.includes("https://github.com/readslate/slate") &&
      aboutLinks.includes("https://github.com/readslate/slate/issues") &&
      aboutLinks.some((href) => href.endsWith("/LICENSE")),
    "About links to source, issues, and license",
  );
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !settingsDialog());
  check(document.activeElement === settingsButton, "Escape closes Settings and restores focus");
  check(!settingsShortcut(), "Ctrl+, opens Settings");
  await wait(() => settingsDialog()?.textContent.includes("Version 1.2.3"));
  check(
    settingsDialog().querySelector('[aria-current="page"]')?.textContent.trim() === "About",
    "Settings remembers the last section",
  );
  settingsDialog()
    .querySelectorAll("button")
    .forEach((item) => item.textContent.trim() === "Close" && item.click());
  await wait(() => !settingsDialog());
  check(document.activeElement === settingsButton, "Closing Settings restores focus");
  check(libraryLink.getAttribute("aria-current") === "location", "Library is current on home");
  check(
    visible(rail) && visible(pane) && !find(".reader-pane"),
    "Library opens without a reader pane",
  );
  const homeWidth = pane.offsetWidth;
  const railWidth = rail.offsetWidth;
  const compact = innerWidth < 640;
  check(
    compact ? homeWidth === innerWidth : homeWidth + railWidth === innerWidth,
    "The collection fills the area beside or below the navigation",
  );
  check(
    visible(libraryLink.querySelector("span")) !== compact,
    "Navigation labels collapse on narrow windows",
  );
  check(
    getComputedStyle(find(".collection-header h1")).fontFamily.includes("Inter"),
    "Collection chrome uses Inter",
  );
  find(".collection-header h1").focus();
  listState = "loaded";
  button("Retry").click();
  await wait(() => document.activeElement === link(0));
  check(document.activeElement === link(0), "The first library article is focused by default");
  press("j");
  check(document.activeElement === link(0), "Disabled single-key shortcuts leave j inactive");
  press("ArrowDown");
  check(
    document.activeElement === link(1),
    "Arrow navigation still works with single-key shortcuts disabled",
  );
  press("ArrowUp");
  press("/");
  await frame();
  check(
    location.pathname === "/" && !find('input[aria-label="Search saved articles"]'),
    "Disabled single-key shortcuts do not open search",
  );
  press("?", { shiftKey: true });
  await frame();
  check(!find("dialog[open]"), "Disabled single-key shortcuts do not open shortcut help");
  check(!settingsShortcut(), "Ctrl+, still opens Settings with single-key shortcuts disabled");
  await wait(() => settingsDialog());
  settingsSection("Keyboard").click();
  await wait(() => settingsDialog().querySelector('input[type="checkbox"]'));
  const restoredToggle = settingsDialog().querySelector('input[type="checkbox"]');
  check(!restoredToggle.checked, "The shortcut preference persists after reopening Settings");
  restoredToggle.click();
  await wait(() => restoredToggle.checked && localStorage.getItem("singleKeyShortcuts") === "true");
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !settingsDialog());
  check(document.activeElement === link(0), "Closing Settings restores article focus");
  listState = "empty";
  rail.querySelector('[aria-label="Archive"]').click();
  await wait(
    () =>
      location.pathname === "/archive" &&
      find(".library-list").textContent.includes("No archived articles yet."),
  );
  libraryLink.click();
  await wait(() => location.pathname === "/" && button("Add your first article"));
  railAdd.focus();
  addShortcut({ repeat: true });
  check(
    addShortcut({ shiftKey: true }) &&
      addShortcut({ altKey: true }) &&
      addShortcut({ metaKey: true }) &&
      addShortcut({ isComposing: true }),
    "Modified and composing chords are left alone",
  );
  await frame();
  check(!urlField(), "A repeated or modified chord cannot open Add article");
  await openAddWithShortcut();
  const input = urlField();
  typeIn(input, "https://example.test/20");
  await wait(() => !button("Save article").disabled);
  check(
    !addShortcut({ repeat: true }) && !addShortcut(),
    "Ctrl+K is consumed while Add article is open",
  );
  await frame();
  check(
    urlField() === input && input.value === "https://example.test/20",
    "Repeated Ctrl+K keeps the URL draft",
  );
  window.webkit.messageHandlers.key.postMessage("Return");
  await wait(() => link(20) && !urlField() && document.activeElement === railAdd);
  const excerpt = link(20).querySelector("p:last-child");
  const lineHeight = parseFloat(getComputedStyle(excerpt).lineHeight);
  check(Math.abs(excerpt.offsetHeight - 2 * lineHeight) <= 1, "Long descriptions occupy two lines");
  if (
    (innerWidth === 960 || innerWidth === 390) !==
    document.documentElement.classList.contains("dark")
  ) {
    find(".theme-toggle").click();
    await frame();
  }
  link(20).click();
  await wait(() => find("article pre"));
  check(!find("[data-html-reader-note]"), "Reader omits the old HTML fallback notice");
  const articleHeader = find(".reader-page header");
  check(
    articleHeader.textContent.includes("example.test") &&
      articleHeader.textContent.includes("Saved "),
    "Reader falls back to site and labels its saved date",
  );
  check(
    !articleHeader.textContent.includes("An excerpt."),
    "List excerpt does not become a reader subtitle",
  );
  await document.fonts.ready;
  const prose = find(".reader-content p");
  const selection = getSelection();
  selection.selectAllChildren(prose);
  const selectionColor = getComputedStyle(prose, "::selection").backgroundColor;
  const dark = document.documentElement.classList.contains("dark");
  const background = (element) => getComputedStyle(element).backgroundColor;
  check(
    background(rail) !== background(pane) && background(pane) === background(find(".reader-pane")),
    "Collection and reader share a surface distinct from navigation",
  );
  check(
    background(libraryLink) === background(link(20)) && background(link(20)) !== background(pane),
    "Current collection and article use the same distinct selection fill",
  );
  check(
    parseFloat(getComputedStyle(link(20).closest("ul")).rowGap) > 0 &&
      getComputedStyle(link(20).closest("li")).borderBottomWidth === "0px",
    "Library rows use spacing between entries",
  );
  check(
    getComputedStyle(find(".reader-toolbar")).borderBottomWidth === "1px" &&
      getComputedStyle(articleHeader).borderBottomWidth === "0px",
    "Only the toolbar has a divider",
  );
  check(selection.toString().trim() === paragraph.trim(), "Article paragraph is selected");
  check(
    selectionColor === (dark ? "rgb(52, 94, 148)" : "rgb(181, 214, 255)"),
    "Article selection uses its theme blue",
  );
  selection.removeAllRanges();
  await frame();
  const anchor = find('[data-text-block="1"] a');
  const readerScroll = find(".reader-scroll");
  const hasOutline = (element) => getComputedStyle(element).outlineStyle !== "none";
  anchor.scrollIntoView({ block: "center" });
  readerScroll.focus({ preventScroll: true });
  await frame();
  selection.setBaseAndExtent(find('[data-text-block="2"]').firstChild, 1, anchor.firstChild, 0);
  await wait(() => button("Highlight") && !button("Highlight").disabled);
  button("Highlight").click();
  await wait(() => find('[role="alert"]'));
  check(find('[role="alert"]').textContent === "Please retry", "Save failure is visible");
  check(!selection.isCollapsed, "Failed save retains selection");
  window.webkit.messageHandlers.key.postMessage("Tab");
  await wait(() => document.activeElement === button("Highlight"));
  window.webkit.messageHandlers.key.postMessage("Return");
  await wait(() => find("article a mark") && !button("Highlight"));
  check(find("article a mark").textContent === "repeat", "Marked link keeps its text");
  back().click();
  await wait(() => !back());
  link(20).click();
  await wait(() => find("article a mark"));
  const mark = find("article mark");
  mark.scrollIntoView({ block: "center" });
  await frame();
  selection.selectAllChildren(mark);
  await frame();
  check(!button("Highlight") && !find(".highlight-trash"), "Selecting marked text shows no action");

  const contextClick = (element) =>
    !element.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: element.getBoundingClientRect().left + 1,
        clientY: element.getBoundingClientRect().top + 1,
      }),
    );
  check(!contextClick(find(".reader-content p")), "Plain text keeps its context menu");
  check(contextClick(mark), "Saved mark handles the context menu");
  await wait(() => find(".highlight-trash"));
  check(!button("Highlight") && !selection.rangeCount, "Trash replaces selection actions");
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !find(".highlight-trash"));
  check(document.activeElement === mark, "Escape returns focus to the mark");

  const actionsButton = find('.reader-toolbar button[aria-haspopup="menu"]');
  check(
    sidebarToggle("highlights") &&
      actionsButton.closest(".article-actions").nextElementSibling === sidebarToggle("highlights"),
    "Highlights toggle follows the article actions",
  );
  sidebarToggle("highlights").click();
  await wait(() => find(".highlight-panel"));
  check(!visible(pane) && !visible(rail), "Highlights belong to the standalone reader");
  check(
    getComputedStyle(find(".highlight-panel")).position === (wide ? "relative" : "absolute"),
    "Highlights use a right sidebar on wide windows and an overlay on narrow ones",
  );
  const openProgress = find(".reader-progress").getBoundingClientRect();
  check(
    Math.abs(openProgress.left) < 1 && Math.abs(openProgress.right - innerWidth) < 1,
    "Reading progress spans the full window with a sidebar open",
  );
  if (!wide) {
    check(
      Number(getComputedStyle(find(".reader-progress")).zIndex) >
        Number(getComputedStyle(find(".highlight-panel")).zIndex),
      "Reading progress stays above overlay sidebars",
    );
  }
  const highlightPanelRect = find(".highlight-panel").getBoundingClientRect();
  check(
    Math.abs(highlightPanelRect.top) < 1 && Math.abs(highlightPanelRect.bottom - innerHeight) < 1,
    "Highlights panel spans the full reader height",
  );
  if (wide) {
    check(
      find(".reader-toolbar-shell").getBoundingClientRect().right <= highlightPanelRect.left + 1 &&
        find(".reader-main").getBoundingClientRect().right <= highlightPanelRect.left + 1,
      "The top bar and article shrink beside the highlights sidebar",
    );
    const resizer = find(".sidebar-resizer");
    const panelWidth = () => find(".highlight-panel").getBoundingClientRect().width;
    check(
      resizer &&
        resizer.getAttribute("role") === "separator" &&
        resizer.getAttribute("aria-valuemin") === "316" &&
        resizer.getAttribute("aria-valuemax") === "542",
      "Highlights sidebar exposes a bounded resize separator",
    );
    resizer.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await wait(() => Math.abs(panelWidth() - 360) < 1);
    check(
      resizer.getAttribute("aria-valuenow") === "360",
      "Double-click resets the highlights width",
    );
    resizer.focus();
    press("ArrowRight");
    await wait(() => Math.abs(panelWidth() - 344) < 1);
    check(
      resizer.getAttribute("aria-valuenow") === "344",
      "Arrow keys narrow the highlights sidebar",
    );
    press("ArrowLeft");
    await wait(() => Math.abs(panelWidth() - 360) < 1);
    const pointer = (type, x) =>
      resizer.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          pointerId: 1,
          pointerType: "mouse",
          clientX: x,
          clientY: 120,
        }),
      );
    pointer("pointerdown", 500);
    pointer("pointermove", 100);
    await wait(() => Math.abs(panelWidth() - 542) < 1);
    pointer("pointerup", 100);
    check(
      resizer.getAttribute("aria-valuenow") === "542",
      "Dragging stops at the maximum highlights width",
    );
    pointer("pointerdown", 500);
    pointer("pointermove", 602);
    await wait(() => Math.abs(panelWidth() - 440) < 1);
    pointer("pointerup", 602);
    check(
      resizer.getAttribute("aria-valuenow") === "440",
      "Dragging resizes the highlights sidebar",
    );
    check(localStorage.getItem("readerHighlightsWidth") === "440", "Highlights width persists");
    pointer("pointerdown", 500);
    pointer("pointermove", 900);
    await wait(() => Math.abs(panelWidth() - 316) < 1);
    pointer("pointerup", 900);
    check(
      resizer.getAttribute("aria-valuenow") === "316",
      "Dragging stops at the minimum highlights width",
    );
    resizer.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await wait(() => Math.abs(panelWidth() - 360) < 1);
  } else {
    check(!visible(find(".sidebar-resizer")), "Sidebar resizing is unavailable in overlay mode");
  }
  const highlightRow = find(".highlight-entry");
  const highlightActions = highlightRow.querySelector(".highlight-actions");
  const highlightTrigger = highlightActions.querySelector("button");
  const highlightMenuItem = (text) =>
    [...find(".highlight-panel").querySelectorAll('[role="menuitem"]')].find(
      (item) => item.querySelector("span")?.textContent === text,
    );
  check(
    highlightTrigger?.getAttribute("aria-haspopup") === "menu",
    "Each highlight has an actions menu",
  );
  check(
    [...highlightRow.children].every((child) => child.textContent.trim() !== "Remove highlight"),
    "Highlight removal is not an inline row button",
  );
  if (matchMedia("(hover: hover) and (pointer: fine)").matches) {
    document.activeElement?.blur();
    await frame();
    check(
      getComputedStyle(highlightActions).opacity === "0",
      "Highlight actions stay hidden until hover or focus",
    );
    highlightTrigger.focus();
    await frame();
    check(getComputedStyle(highlightActions).opacity === "1", "Focus reveals highlight actions");
  }
  const quoteButton = highlightRow.querySelector(".highlight-quote");
  quoteButton.focus();
  await frame();
  const quoteStyle = getComputedStyle(quoteButton);
  const quoteIndicator = getComputedStyle(quoteButton, "::after");
  check(
    quoteStyle.outlineStyle === "none" &&
      parseFloat(quoteIndicator.left) < 0 &&
      quoteIndicator.width === "3px" &&
      quoteIndicator.backgroundColor !== "rgba(0, 0, 0, 0)",
    "Focused highlights use the reader's left indicator instead of an outline",
  );
  highlightTrigger.click();
  await wait(
    () =>
      find(".highlight-menu:popover-open") &&
      document.activeElement === highlightMenuItem("Add note"),
  );
  check(
    document.activeElement === highlightMenuItem("Add note"),
    "The highlight menu focuses its first action",
  );
  check(
    [...find(".highlight-menu:popover-open").querySelectorAll("kbd")]
      .map((key) => key.textContent)
      .join(" ") === "N Ctrl+Del",
    "The highlight menu advertises note and removal shortcuts",
  );
  press("ArrowDown");
  check(
    document.activeElement === highlightMenuItem("Remove highlight"),
    "Arrow keys move through highlight actions",
  );
  press("ArrowUp");
  highlightMenuItem("Add note").click();
  await wait(
    () =>
      highlightRow.querySelector("textarea") &&
      document.activeElement === highlightRow.querySelector("textarea"),
  );
  const noteField = highlightRow.querySelector("textarea");
  const noteDraft = "  Remember this\nSecond line  ";
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(
    noteField,
    noteDraft,
  );
  noteField.dispatchEvent(new Event("input", { bubbles: true }));
  button("Save").click();
  await wait(
    () => highlightRow.querySelector('[role="alert"]')?.textContent === "Could not save note.",
  );
  check(
    noteField.value === noteDraft && document.activeElement === noteField,
    "A failed note save keeps the draft",
  );
  button("Save").click();
  await wait(
    () =>
      !highlightRow.querySelector("textarea") &&
      highlightRow.querySelector(".highlight-note")?.textContent === "Remember this\nSecond line",
  );
  check(savedHighlight.note === "Remember this\nSecond line", "Highlight notes are stored");
  check(
    document.activeElement === highlightTrigger,
    "Finishing a note returns focus to the highlight actions",
  );
  highlightTrigger.click();
  await wait(() => find(".highlight-menu:popover-open"));
  check(
    highlightMenuItem("Edit note")?.querySelector("kbd")?.textContent === "N",
    "Saved notes use Edit note in the menu with its shortcut",
  );
  highlightMenuItem("Edit note").click();
  await wait(
    () =>
      highlightRow.querySelector("textarea") &&
      document.activeElement === highlightRow.querySelector("textarea"),
  );
  press("Escape");
  await wait(() => !highlightRow.querySelector("textarea"));
  check(
    find(".highlight-panel") && highlightRow.querySelector(".highlight-note"),
    "Escape cancels note editing without closing the sidebar",
  );
  highlightTrigger.click();
  await wait(() => find(".highlight-menu:popover-open"));
  highlightMenuItem("Edit note").click();
  await wait(
    () =>
      highlightRow.querySelector("textarea") &&
      document.activeElement === highlightRow.querySelector("textarea"),
  );
  const clearedField = highlightRow.querySelector("textarea");
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(
    clearedField,
    "   ",
  );
  clearedField.dispatchEvent(new Event("input", { bubbles: true }));
  button("Save").click();
  await wait(
    () => !highlightRow.querySelector("textarea") && !highlightRow.querySelector(".highlight-note"),
  );
  check(savedHighlight.note === null, "Saving a blank note clears it");
  await wait(() => document.activeElement === highlightTrigger);
  press("N", { shiftKey: true });
  await wait(
    () =>
      highlightRow.querySelector("textarea") &&
      document.activeElement === highlightRow.querySelector("textarea"),
  );
  check(highlightRow.querySelector("textarea").value === "", "N opens the note editor");
  check(
    press("N", { shiftKey: true }) && press("Delete", { ctrlKey: true }),
    "Note editing keeps its typing keys and Ctrl+Delete",
  );
  await frame();
  check(
    savedHighlight && highlightRow.querySelector("textarea"),
    "Highlight shortcuts stay inactive while editing a note",
  );
  press("Escape");
  await wait(
    () => !highlightRow.querySelector("textarea") && document.activeElement === highlightTrigger,
  );
  check(!settingsShortcut(), "Ctrl+, opens settings to manage highlight shortcuts");
  await wait(() => settingsDialog());
  settingsSection("Keyboard").click();
  await wait(() => settingsDialog().querySelector('input[type="checkbox"]'));
  const noteShortcutToggle = settingsDialog().querySelector('input[type="checkbox"]');
  noteShortcutToggle.click();
  await wait(
    () => !noteShortcutToggle.checked && localStorage.getItem("singleKeyShortcuts") === "false",
  );
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !settingsDialog());
  highlightTrigger.focus();
  check(
    press("N", { shiftKey: true }),
    "Disabled single-key shortcuts leave the highlight note shortcut inactive",
  );
  await frame();
  check(!highlightRow.querySelector("textarea"), "Disabled N does not open the note editor");
  highlightTrigger.click();
  await wait(() => find(".highlight-menu:popover-open"));
  check(
    !highlightMenuItem("Add note")?.querySelector("kbd") &&
      highlightMenuItem("Remove highlight")?.querySelector("kbd")?.textContent === "Ctrl+Del",
    "Disabling single-key shortcuts hides N but keeps Ctrl+Delete",
  );
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !find(".highlight-menu:popover-open"));
  highlightTrigger.focus();
  check(!settingsShortcut(), "Ctrl+, reopens settings to restore single-key shortcuts");
  await wait(() => settingsDialog());
  settingsSection("Keyboard").click();
  await wait(() => settingsDialog().querySelector('input[type="checkbox"]'));
  const restoreNoteShortcutToggle = settingsDialog().querySelector('input[type="checkbox"]');
  restoreNoteShortcutToggle.click();
  await wait(
    () =>
      restoreNoteShortcutToggle.checked && localStorage.getItem("singleKeyShortcuts") === "true",
  );
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !settingsDialog());
  find(".highlight-quote").click();
  check(document.activeElement.matches("mark"), "Jump focuses marked text");
  check(
    press("N", { shiftKey: true }) && press("Delete", { ctrlKey: true }) && savedHighlight,
    "Highlight shortcuts ignore focus outside the sidebar row",
  );
  if (!wide) {
    await wait(() => !find(".highlight-panel"));
    sidebarToggle("highlights").click();
    await wait(() => find(".highlight-panel"));
  }
  sidebarToggle("highlights").click();
  await wait(() => !find(".highlight-panel"));
  const nextMark = find('[data-text-block="2"] mark');
  nextMark.scrollIntoView({ block: "center" });
  await frame();
  check(contextClick(nextMark), "Any fragment of a highlight opens its trash action");
  await wait(() => find(".highlight-trash"));
  const trash = find(".highlight-trash");
  trash.click();
  await wait(() => find(".highlight-feedback")?.textContent === "Could not delete. Try again.");
  check(
    find("mark") && find(".highlight-trash") === trash,
    "Delete failure keeps the mark and allows retry",
  );
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !find(".highlight-trash"));
  sidebarToggle("highlights").click();
  await wait(() => find(".highlight-panel"));
  find(".highlight-actions > button").click();
  await wait(() => find(".highlight-menu:popover-open"));
  highlightMenuItem("Remove highlight").click();
  await wait(
    () =>
      !find("mark") &&
      !find(".highlight-trash") &&
      !find(".highlight-feedback") &&
      find(".highlight-panel")?.textContent.includes("No highlights yet."),
  );
  sidebarToggle("highlights").click();
  await wait(() => !find(".highlight-panel"));
  const scroll = find(".reader-scroll");
  check(
    libraryLink.getAttribute("aria-current") === "location" &&
      link(20).getAttribute("aria-current") === "page",
    "Library and selected article are both current",
  );
  check(
    find(".reader-pane").offsetWidth === innerWidth && !visible(pane) && !visible(rail),
    "The reader takes the full window at every width",
  );
  check(scroll.scrollWidth === scroll.clientWidth, "Wide code contained within article");
  if (wide) {
    const passage = find('[data-text-block="10"]');
    const atPassage = () => {
      const top = scroll.getBoundingClientRect().top;
      const box = passage.getBoundingClientRect();
      return box.top < top && box.bottom > top;
    };
    scroll.scrollTop +=
      passage.getBoundingClientRect().top - scroll.getBoundingClientRect().top + 8;
    await frame();
    check(atPassage(), "The test passage is at the top of the reader");
    sidebarToggle("highlights").click();
    await wait(() => find(".highlight-panel"));
    check(atPassage(), "Opening the Highlights sidebar keeps the same passage in view");
    const resizeHandle = find(".sidebar-resizer");
    const passageWidth = find(".highlight-panel").getBoundingClientRect().width;
    resizeHandle.focus();
    press("ArrowLeft");
    await wait(
      () =>
        Math.abs(
          find(".highlight-panel").getBoundingClientRect().width - Math.min(542, passageWidth + 16),
        ) < 1,
    );
    check(atPassage(), "Resizing the Highlights sidebar keeps the same passage in view");
    press("ArrowRight");
    await wait(
      () => Math.abs(find(".highlight-panel").getBoundingClientRect().width - passageWidth) < 1,
    );
    check(atPassage(), "Restoring the Highlights sidebar width keeps the same passage in view");
    sidebarToggle("highlights").click();
    await wait(() => !find(".highlight-panel"));
    check(atPassage(), "Closing the Highlights sidebar keeps the same passage in view");
  }
  const toolbarShell = () => find(".reader-toolbar-shell");
  const progressBar = find(".reader-progress");
  const checkProgressAboveToolbar = () => {
    const rect = progressBar.getBoundingClientRect();
    check(
      Math.abs(
        progressBar.getBoundingClientRect().top - toolbarShell().getBoundingClientRect().top,
      ) < 1 &&
        Number(getComputedStyle(progressBar).zIndex) >
          Number(getComputedStyle(toolbarShell()).zIndex),
      "Reading progress stays above the toolbar at the top of the viewport",
    );
    check(
      Math.abs(rect.left) < 1 && Math.abs(rect.right - innerWidth) < 1,
      "Reading progress spans the full reader width",
    );
  };
  scroll.focus({ preventScroll: true });
  scroll.scrollTop = 0;
  await frame();
  await wait(() => toolbarShell().dataset.retracted === "false");
  checkProgressAboveToolbar();
  scroll.scrollTop = scroll.scrollHeight;
  await wait(() => toolbarShell().dataset.retracted === "true");
  check(
    scroll.scrollTop > 0 && toolbarShell().getBoundingClientRect().top >= 0,
    "Toolbar stays at the top edge",
  );
  const isToolbarHidden = () =>
    find(".reader-toolbar").getBoundingClientRect().bottom <=
    toolbarShell().getBoundingClientRect().top + 1;
  if (matchMedia("(hover: hover)").matches) {
    window.webkit.messageHandlers.motion.postMessage("100,100");
    await wait(isToolbarHidden);
    window.webkit.messageHandlers.motion.postMessage("100,3");
    await wait(() => !isToolbarHidden());
    checkProgressAboveToolbar();
    window.webkit.messageHandlers.motion.postMessage("100,100");
    await wait(isToolbarHidden);
  }
  back().focus();
  await wait(() => !isToolbarHidden());
  scroll.focus({ preventScroll: true });
  scroll.scrollTop -= 50;
  await wait(() => toolbarShell().dataset.retracted === "false" && !isToolbarHidden());
  scroll.scrollTop = scroll.scrollHeight;
  await wait(() => toolbarShell().dataset.retracted === "true");
  if (wide) {
    const top = find("article pre").getBoundingClientRect().top;
    const focusTheme = darkTheme();
    themeShortcut();
    await wait(() => darkTheme() !== focusTheme);
    check(
      document.activeElement === scroll && !visible(rail),
      "Theme shortcut preserves reader focus",
    );
    themeShortcut();
    await wait(() => darkTheme() === focusTheme);
    await openAddWithShortcut();
    window.webkit.messageHandlers.key.postMessage("Escape");
    await wait(() => !urlField() && document.activeElement === scroll);
    check(!visible(pane) && location.pathname === "/read/20", "Add article preserves the reader");
    press("F11");
    await wait(() => fullscreen);
    getSelection().selectAllChildren(find(".reader-content p"));
    press("Escape");
    check(
      getSelection().isCollapsed && fullscreen,
      "Escape clears selection before exiting fullscreen",
    );
    press("Escape");
    await wait(() => !fullscreen);
    check(location.pathname === "/read/20", "Escape exits fullscreen and keeps the article open");
    check(
      Math.abs(find("article pre").getBoundingClientRect().top - top) < 2,
      "Toolbar visibility preserves the passage",
    );
    back().click();
    await wait(() => visible(pane));
    link(21).click();
    await wait(() => find("article")?.textContent.includes("Legacy text"));
    check(
      !find(".reader-scroll").scrollTop && sidebarToggle("highlights"),
      "Legacy article opens at its beginning with highlights available",
    );
    check(!find("[data-html-reader-note]"), "Reader no longer shows an HTML fallback notice");
    const fallbackText = find(".reader-content p");
    getSelection().selectAllChildren(fallbackText);
    await wait(() => button("Highlight") && !button("Highlight").disabled);
    check(getSelection().toString().includes("Legacy text"), "Legacy HTML supports selection");
    button("Highlight").click();
    await wait(() => fallbackText.querySelector('mark[data-highlight-id="legacy-mark"]'));
    check(getSelection().isCollapsed, "Legacy HTML highlights save at text offsets");
    check(
      find(".reader-page header").textContent.includes("A source subtitle.") &&
        find(".reader-page header").textContent.includes("Journal") &&
        !find(".reader-page header").textContent.includes("Saved "),
      "Reader shows source subtitle, publisher, and publication date",
    );
    check(link(21).getAttribute("aria-current") === "page", "Selected row");
  }
  const selected = wide ? 21 : 20;
  back().focus();
  window.webkit.messageHandlers.key.postMessage("Return");
  await wait(() => location.pathname === "/" && document.activeElement === link(selected));
  check(
    visible(rail) && visible(pane) && !find(".reader-pane"),
    "Back returns to the standalone library",
  );
  check(pane.offsetWidth === homeWidth, "Back restores collection geometry");
  const bounds = link(selected).getBoundingClientRect();
  check(
    bounds.top >= -1 && bounds.bottom <= innerHeight + 1,
    `Selected row visible in overview (${bounds.top}, ${bounds.bottom} of ${innerHeight}, list ${find(".library-scroll").scrollTop})`,
  );
  history.back();
  await wait(() => find("article"));
  history.forward();
  await wait(() => location.pathname === "/" && !find("article"));
  link(24).click();
  await wait(() => find(".reader-page")?.textContent.includes("Article not found"));
  back().click();
  await wait(() => location.pathname === "/" && !back());

  const readerActions = () => find('.reader-toolbar button[aria-haspopup="menu"]');
  const rowActions = (id) => link(id)?.parentElement.querySelector('button[aria-haspopup="menu"]');
  const menu = () => find(".article-menu:popover-open");
  const choose = (text) =>
    [...menu().querySelectorAll("button")]
      .find((b) => b.querySelector("span").textContent === text)
      .click();
  const openMenu = async (trigger) => {
    trigger.focus({ preventScroll: true });
    trigger.click();
    await wait(() => menu()?.contains(document.activeElement));
  };
  link(21).click();
  await wait(() => readerActions());
  check(
    sidebarToggle("highlights") && visible(readerActions()),
    "Every reader has highlights and article actions",
  );
  await openMenu(readerActions());
  check(back().title === "Back to Library", "Back tooltip names the destination");
  check(
    [...menu().querySelectorAll("kbd")].map((key) => key.textContent).join(" ") === "e i #",
    "Article menu shows archive, edit details, and delete keys",
  );
  window.webkit.messageHandlers.key.postMessage("Down");
  await wait(() => document.activeElement.querySelector("span")?.textContent === "Edit details");
  window.webkit.messageHandlers.key.postMessage("Down");
  await wait(() => document.activeElement.querySelector("span")?.textContent === "Delete");
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !menu());
  check(document.activeElement === readerActions(), "Escape returns to the menu trigger");
  await openMenu(readerActions());
  choose("Archive");
  await wait(() => find(".article-action-error")?.textContent === "Archive failed");
  check(location.pathname === "/read/21", "Failed move keeps article open");
  await openMenu(readerActions());
  choose("Archive");
  await wait(() => location.pathname === "/" && !link(21));
  rail.querySelector('[aria-label="Archive"]').click();
  await wait(() => location.pathname === "/archive" && link(21));
  link(21).click();
  await wait(() => location.pathname === "/archive/read/21" && readerActions());
  await openMenu(readerActions());
  choose("Move to Library");
  await wait(() => location.pathname === "/archive" && !link(21));
  libraryLink.click();
  await wait(() => link(21));

  const detailsDialog = () => find('[role="dialog"][aria-label="Article details"]');
  const detailsInput = (label) =>
    [...(detailsDialog()?.querySelectorAll("label") ?? [])]
      .find((item) => item.querySelector("span")?.textContent === label)
      ?.querySelector("input");
  const detailFact = (label) =>
    [...(detailsDialog()?.querySelectorAll("dt") ?? [])].find((item) => item.textContent === label)
      ?.nextElementSibling?.textContent;

  link(21).focus();
  press("i");
  await wait(() => detailsDialog()?.textContent.includes("Article 21"));
  check(
    detailFact("Title") === "Article 21" &&
      detailFact("Author") === "Ada, Lin" &&
      detailFact("Site name") === "Journal" &&
      detailFact("Published")?.includes("2026") &&
      detailFact("Original link") === "https://example.test/21" &&
      Boolean(detailFact("Saved")) &&
      detailFact("Reading time") === "5 min" &&
      detailFact("Highlights") === "2" &&
      !detailsDialog().querySelector("input"),
    "Details card shows effective metadata and read-only article facts",
  );
  check(
    button("Close") && button("Edit details") && document.activeElement === button("Edit details"),
    "Details card presents its read-view actions",
  );
  press("e");
  await frame();
  check(
    detailsDialog() && location.pathname === "/" && link(21)?.getAttribute("href") === "/read/21",
    "Global article shortcuts are disabled while the details card is open",
  );
  button("Edit details").click();
  await wait(() => detailsInput("Title"));
  check(
    detailsDialog().querySelectorAll("input").length === 4 &&
      detailsInput("Title").value === "Article 21" &&
      detailsInput("Author").value === "Ada, Lin" &&
      detailsInput("Site name").value === "Journal" &&
      detailsInput("Published date").value === "2026-01-01" &&
      document.activeElement === detailsInput("Title") &&
      !button("Reset to original"),
    "Edit details exposes only the editable metadata fields",
  );
  typeIn(detailsInput("Title"), "Temporary title");
  press("Escape");
  await wait(() => !detailsInput("Title") && detailsDialog());
  check(
    detailsDialog().textContent.includes("Article 21") &&
      document.activeElement === button("Edit details"),
    "Escape cancels metadata editing without closing the card",
  );
  press("Escape");
  await wait(() => !detailsDialog());
  check(
    document.activeElement === rowActions(21),
    "Escape closes the details card and restores focus to its trigger",
  );
  press("i");
  await wait(() => detailsDialog()?.textContent.includes("Article 21"));
  button("Edit details").click();
  await wait(() => detailsInput("Title"));
  typeIn(detailsInput("Title"), "Edited twenty-one");
  typeIn(detailsInput("Author"), "Grace Hopper");
  typeIn(detailsInput("Site name"), "Edited Site");
  typeIn(detailsInput("Published date"), "2024-05-06");
  press("e");
  check(
    detailsInput("Title")?.value === "Edited twenty-one" && location.pathname === "/",
    "Article shortcuts remain disabled while editing metadata",
  );
  button("Save changes").click();
  await wait(
    () => !detailsInput("Title") && detailsDialog()?.textContent.includes("Edited twenty-one"),
  );
  check(
    detailFact("Title") === "Edited twenty-one" &&
      detailFact("Author") === "Grace Hopper" &&
      detailFact("Site name") === "Edited Site" &&
      detailFact("Published") === "May 6, 2024" &&
      detailFact("Original link") === "https://example.test/21" &&
      !button("Reset to original"),
    "Saving updates the details card and returns to its read view",
  );
  await wait(
    () =>
      link(21)?.textContent.includes("Edited twenty-one") &&
      link(21)?.textContent.includes("Edited Site"),
  );
  check(
    link(21).textContent.includes("Edited twenty-one") &&
      link(21).textContent.includes("Edited Site"),
    "Saving refreshes the library list",
  );
  button("Close").click();
  await wait(() => !detailsDialog());
  check(document.activeElement === rowActions(21), "Close restores focus to the details trigger");
  const searchField = () => find('input[aria-label="Search saved articles"]');
  press("/");
  await wait(() => searchField() && document.activeElement === searchField());
  typeIn(searchField(), "grace hopper");
  await wait(() => link(21)?.textContent.includes("Edited twenty-one"));
  check(link(21).textContent.includes("Edited Site"), "Search uses edited metadata");
  typeIn(searchField(), "ada, lin");
  await wait(() => find(".library-list").textContent.includes("No matching articles."));
  check(!link(21), "Search no longer matches replaced parsed metadata");
  typeIn(searchField(), "edited site");
  await wait(() => link(21));
  check(link(21).textContent.includes("Edited twenty-one"), "Search matches edited site");
  searchField().focus();
  press("Escape");
  await wait(() => !searchField());
  link(21).click();
  await wait(() => find(".reader-page header")?.textContent.includes("Edited twenty-one"));
  await wait(() => document.activeElement === find(".reader-scroll"));
  const editedHeader = find(".reader-page header").textContent;
  check(
    editedHeader.includes("Grace Hopper") &&
      editedHeader.includes("Edited Site") &&
      editedHeader.includes("May 6, 2024"),
    "The open reader header uses edited metadata",
  );
  press(".");
  await wait(() => menu()?.contains(document.activeElement));
  check(menu().textContent.includes("Edit details"), "The dot shortcut opens the article menu");
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !menu());
  find(".reader-scroll").focus();
  press("i");
  await wait(() => detailsDialog()?.textContent.includes("Edited twenty-one"));
  button("Edit details").click();
  await wait(() => button("Reset to original"));
  button("Reset to original").click();
  await wait(
    () =>
      !detailsInput("Title") &&
      detailFact("Title") === "Article 21" &&
      detailFact("Author") === "Ada, Lin" &&
      detailFact("Site name") === "Journal" &&
      detailFact("Published")?.includes("2026") &&
      Boolean(detailFact("Original link")),
  );
  check(
    detailFact("Original link") === "https://example.test/21" &&
      detailFact("Published")?.includes("2026"),
    "Reset restores parsed metadata in the details card",
  );
  await wait(
    () =>
      find(".reader-page header")?.textContent.includes("Article 21") &&
      find(".reader-page header")?.textContent.includes("Journal") &&
      !find(".reader-page header")?.textContent.includes("Edited Site"),
  );
  const presentation = detailsDialog().parentElement;
  presentation.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await wait(() => !detailsDialog());
  check(
    document.activeElement === readerActions() && location.pathname === "/read/21",
    "Backdrop click closes the details card and restores reader focus",
  );
  back().click();
  await wait(() => location.pathname === "/" && link(21));
  await wait(() => document.activeElement === link(21));
  check(
    link(21).textContent.includes("Article 21") && link(21).textContent.includes("Journal"),
    "Reset refreshes the library list",
  );

  link(22).scrollIntoView({ block: "center" });
  await openMenu(rowActions(22));
  choose("Archive");
  await wait(() => !link(22));
  history.pushState(null, "", "/read/22");
  window.dispatchEvent(new PopStateEvent("popstate"));
  await wait(() => location.pathname === "/archive/read/22" && readerActions());
  check(back().title === "Back to Archive", "Archived reader Back names Archive");
  back().click();
  await wait(() => location.pathname === "/archive" && document.activeElement === link(22));
  libraryLink.click();
  await wait(() => link(21));

  await openMenu(rowActions(21));
  choose("Delete");
  await wait(() => find("dialog[open]"));
  check(
    document.activeElement === button("Cancel") &&
      find("dialog").textContent.includes("Article 21"),
    "Delete confirmation names the article and focuses Cancel",
  );
  button("Cancel").click();
  await wait(() => !find("dialog[open]"));
  check(document.activeElement === rowActions(21), "Cancel restores focus and keeps the row");
  link(21).click();
  await wait(() => readerActions());
  await openMenu(readerActions());
  choose("Delete");
  await wait(() => button("Delete article"));
  button("Delete article").click();
  await wait(() => find('dialog [role="alert"]')?.textContent === "Delete failed");
  check(location.pathname === "/read/21", "Delete failure keeps the reader and confirmation");
  button("Delete article").click();
  await wait(() => location.pathname === "/" && !link(21) && !find("dialog[open]"));
  await wait(() => document.activeElement === link(22) || document.activeElement === link(23));

  const libraryScroll = find(".library-scroll");
  libraryScroll.focus();
  check(
    document.activeElement === libraryScroll && !hasOutline(libraryScroll),
    "The library scroll pane can take focus without a full-pane outline",
  );
  press("k");
  check(document.activeElement === link(49), "k enters the list at the last row");
  find(".library-scroll").focus();
  press("j");
  check(document.activeElement === link(0), "j enters the list at the first row");
  press("k");
  check(document.activeElement === link(0), "k stops at the first row");
  press("j", { repeat: true });
  check(document.activeElement === link(1), "Held j advances the focused row");
  window.webkit.messageHandlers.key.postMessage("k");
  await wait(() => document.activeElement === link(0));
  window.webkit.messageHandlers.key.postMessage("j");
  await wait(() => document.activeElement === link(1));
  press("ArrowDown");
  check(document.activeElement === link(2), "Down moves to the next library row");
  press("ArrowUp");
  check(document.activeElement === link(1), "Up moves to the previous library row");
  const focusColor = darkTheme() ? "rgb(154, 156, 162)" : "rgb(106, 108, 113)";
  check(
    hasOutline(link(1)) && getComputedStyle(link(1)).outlineColor === focusColor,
    "Focused library rows retain a neutral indicator",
  );
  window.webkit.messageHandlers.key.postMessage("Tab");
  await wait(() => document.activeElement === rowActions(1));
  check(
    hasOutline(rowActions(1)) && getComputedStyle(rowActions(1)).outlineColor === focusColor,
    "Focused buttons use the same neutral indicator",
  );
  link(1).focus();
  press("?", { shiftKey: true });
  await wait(() => find("dialog[open]")?.textContent.includes("Keyboard shortcuts"));
  check(
    find("dialog[open]").textContent.includes("Move between Contents or Highlights items"),
    "Keyboard help describes sidebar navigation",
  );
  check(
    [...find("dialog[open]").querySelectorAll("kbd")].some((key) => key.textContent === "Ctrl+K"),
    "Keyboard help lists Ctrl+K",
  );
  check(
    [...find("dialog[open]").querySelectorAll("kbd")].some(
      (key) => key.textContent === "Alt+Shift+D",
    ),
    "Keyboard help lists Alt+Shift+D",
  );
  check(
    [...find("dialog[open]").querySelectorAll("kbd")].some((key) => key.textContent === "i") &&
      [...find("dialog[open]").querySelectorAll("kbd")].some((key) => key.textContent === "."),
    "Keyboard help lists details and article menu shortcuts",
  );
  check(
    [...find("dialog[open]").querySelectorAll("kbd")].some((key) => key.textContent === "N") &&
      [...find("dialog[open]").querySelectorAll("kbd")].some(
        (key) => key.textContent === "Ctrl+Delete",
      ),
    "Keyboard help lists highlight note and removal shortcuts",
  );
  check(addShortcut(), "Keyboard help keeps ownership of its keys");
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !find("dialog[open]"));
  check(!urlField() && document.activeElement === link(1), "Help restores focus");
  press("#", { shiftKey: true });
  await wait(() => find("dialog[open]")?.textContent.includes("Article 1"));
  check(document.activeElement === button("Cancel"), "Keyboard delete focuses Cancel");
  check(addShortcut(), "Delete confirmation keeps ownership of its keys");
  press("e");
  button("Cancel").click();
  await wait(() => !find("dialog[open]"));
  check(!urlField() && document.activeElement === link(1), "Cancel returns to the row");
  press("Enter");
  await wait(() => location.pathname === "/read/1" && readerActions());
  const openedViewport = find(".reader-scroll");
  check(
    document.activeElement === openedViewport,
    "Opening with Enter focuses the article viewport",
  );
  const currentParagraph = () => find(".reader-content p[data-reader-current]");
  const initialParagraph = currentParagraph();
  check(initialParagraph, "Opening an article marks a paragraph");
  press("j");
  check(
    currentParagraph() !== initialParagraph && document.activeElement === openedViewport,
    "j changes the marked paragraph while the viewport keeps focus",
  );
  press("k");
  check(currentParagraph() === initialParagraph, "k returns to the previous paragraph");
  check(!settingsShortcut(), "Ctrl+, opens Settings from the reader");
  await wait(() => settingsDialog());
  settingsSection("Keyboard").click();
  await wait(() => settingsDialog().querySelector('input[type="checkbox"]'));
  const readerToggle = settingsDialog().querySelector('input[type="checkbox"]');
  readerToggle.click();
  await wait(() => !readerToggle.checked);
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !settingsDialog());
  check(document.activeElement === openedViewport, "Closing Settings returns focus to the reader");
  press("j");
  check(
    currentParagraph() === initialParagraph,
    "Disabled single-key shortcuts leave paragraph j inactive",
  );
  press("ArrowDown");
  check(
    currentParagraph() !== initialParagraph,
    "Arrow keys still navigate paragraphs with single-key shortcuts disabled",
  );
  press("ArrowUp");
  await wait(() => currentParagraph() === initialParagraph);
  press("h");
  await frame();
  check(
    !savedParagraphHighlight,
    "Disabled single-key shortcuts leave paragraph highlighting inactive",
  );
  check(!settingsShortcut(), "Ctrl+, still opens Settings from the reader");
  await wait(() => settingsDialog());
  settingsSection("Keyboard").click();
  await wait(() => settingsDialog().querySelector('input[type="checkbox"]'));
  const readerRestoredToggle = settingsDialog().querySelector('input[type="checkbox"]');
  readerRestoredToggle.click();
  await wait(() => readerRestoredToggle.checked);
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !settingsDialog());
  check(
    document.activeElement === openedViewport,
    "The reader regains focus after Settings closes",
  );
  press("h", { repeat: true });
  check(!savedParagraphHighlight, "Held h does not start a highlight request");
  window.webkit.messageHandlers.key.postMessage("h");
  await wait(() => initialParagraph.querySelector('mark[data-highlight-id="paragraph-mark"]'));
  check(
    document.activeElement === openedViewport && getSelection().isCollapsed,
    "Highlighting the paragraph keeps reader focus and avoids a text selection",
  );
  await openAddWithShortcut();
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !urlField() && document.activeElement === openedViewport);
  check(location.pathname === "/read/1", "Escape dismisses Add article without closing the reader");
  getSelection().selectAllChildren(find(".reader-content p"));
  press("e");
  press("#", { shiftKey: true });
  check(
    !find("dialog[open]") && location.pathname === "/read/1",
    "Reading selection owns its keys",
  );
  getSelection().removeAllRanges();
  await openMenu(readerActions());
  press("e");
  press("#", { shiftKey: true });
  check(addShortcut(), "Open article menu keeps ownership of Ctrl+K");
  await frame();
  check(menu() && !find("dialog[open]") && !urlField(), "Open menu owns its keys");
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !menu());
  press("Escape");
  await wait(() => location.pathname === "/" && document.activeElement === link(1));
  press("e");
  await wait(() => !link(1));
  rail.querySelector('[aria-label="Archive"]').click();
  await wait(() => location.pathname === "/archive" && link(1));
  link(1).focus();
  window.webkit.messageHandlers.key.postMessage("Ctrl+k");
  await wait(() => urlField() && document.activeElement === urlField());
  button("Cancel").click();
  await wait(() => !urlField() && document.activeElement === link(1));
  check(location.pathname === "/archive", "Add article preserves Archive");
  press("Enter");
  await wait(() => location.pathname === "/archive/read/1" && readerActions());
  press("e");
  await wait(() => location.pathname === "/archive" && !link(1));
  libraryLink.click();
  await wait(() => link(1));
  check(
    railAdd.title === "Add article (Ctrl+K)" &&
      railAdd.getAttribute("aria-keyshortcuts") === "Control+K",
    "The Add article button advertises Ctrl+K",
  );
  railAdd.click();
  await wait(() => urlField() && document.activeElement === urlField());
  press("e");
  press("#", { shiftKey: true });
  check(!find("dialog[open]") && link(1), "Typing keys in Add Article leaves articles alone");
  button("Cancel").click();
  await wait(() => !urlField());
  rows.find((row) => row.id === "3").archived = true;
  press("/");
  const field = () => find('input[aria-label="Search saved articles"]');
  await wait(() => field() && document.activeElement === field());
  const searchFor = (text) => typeIn(field(), text);
  searchFor("slow");
  await wait(() => resolveSlowSearch);
  searchFor("phrase");
  await wait(() => link(1) && link(3) && !link(0));
  resolveSlowSearch([rows[0]]);
  await frame();
  check(!link(0), "A late search response cannot replace the latest results");
  check(link(3).textContent.includes("Archived"), "Archived result is labeled");
  await openAddWithShortcut();
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !urlField() && document.activeElement === field());
  check(field().value === "phrase", "Add article preserves the search query");
  press("Enter");
  check(document.activeElement === link(1), "Enter in the search field focuses the first result");
  press("j");
  check(document.activeElement === link(3), "j navigates search results");
  press("Enter");
  await wait(() => location.pathname === "/archive/read/3" && readerActions());
  check(
    field().value === "phrase" && !visible(pane),
    "Opening a result preserves the query offscreen",
  );
  press("Escape");
  await wait(() => location.pathname === "/archive" && document.activeElement === link(3));
  press("e");
  await wait(
    () => !link(3)?.textContent.includes("Archived") && link(3)?.getAttribute("href") === "/read/3",
  );
  field().focus();
  searchFor("missing");
  await wait(() => find(".library-list").textContent.includes("No matching articles."));
  searchFor("retry");
  await wait(() => find('.library-list [role="alert"]')?.textContent === "Search failed");
  button("Retry").click();
  await wait(() => link(3));
  link(3).click();
  await wait(() => location.pathname === "/read/3" && readerActions());
  press("/");
  await wait(
    () => location.pathname === "/" && visible(pane) && document.activeElement === field(),
  );
  check(
    field().value === "retry",
    "Search from the reader returns to the collection and restores the query",
  );
  field().focus();
  press("Escape");
  await wait(() => !field());
  const progress = () => Number(find(".reader-progress")?.getAttribute("aria-valuenow"));
  for (const id of ["6", "7"]) {
    if (location.pathname !== "/") {
      libraryLink.click();
      await wait(() => location.pathname === "/" && link(id));
    }
    link(id).click();
    await wait(() => find(".reader-page article") || find("article .reader-content"));
    const reading = find(".reader-scroll");
    check(
      document.activeElement === reading,
      "Structured and legacy articles open with viewport focus",
    );
    if (id === "7") {
      const initial = currentParagraph();
      check(initial, "Legacy HTML paragraphs get a navigation indicator");
      press("j");
      check(currentParagraph() !== initial, "Legacy HTML paragraphs support j navigation");
      press("k");
      check(currentParagraph() === initial, "Legacy HTML paragraphs support k navigation");
    }
    await document.fonts.ready;
    const anchor = find('[data-text-block="10"]');
    const position =
      id === "6"
        ? anchor.getBoundingClientRect().top - reading.getBoundingClientRect().top + 5
        : 540;
    reading.scrollTop = position;
    await wait(() => progress() > 0);
    const appearance = find('button[aria-label="Appearance"]');
    appearance.click();
    await wait(() => find(".appearance:popover-open"));
    const popup = find(".appearance");
    check(
      popup.getBoundingClientRect().left >= 0 && popup.getBoundingClientRect().right <= innerWidth,
      "Appearance fits the viewport",
    );
    const oldFraction = progress();
    popup.querySelector('[aria-label="Increase font size"]').click();
    await wait(() => getComputedStyle(find(".reader-content")).fontSize === "21px");
    if (anchor)
      check(
        Math.abs(anchor.getBoundingClientRect().top - reading.getBoundingClientRect().top) < 10,
        "Resizing keeps the structured passage in view",
      );
    else check(Math.abs(progress() - oldFraction) < 0.1, "Resizing retains legacy progress");
    const fontMenu = popup.querySelector("select");
    fontMenu.value = "Literata";
    fontMenu.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(() => getComputedStyle(find(".reader-content")).fontFamily.includes("Literata"));
    await document.fonts.ready;
    check(document.fonts.check("20px Literata"), "Bundled reading font loaded");
    button("Justified").click();
    await wait(() => getComputedStyle(find(".reader-content p")).textAlign === "justify");
    check(
      JSON.parse(localStorage.getItem("readerTypography")).font === "Literata",
      "Font choice persists",
    );
    button("Reset").click();
    await wait(() => getComputedStyle(find(".reader-content")).fontSize === "20px");
    window.webkit.messageHandlers.key.postMessage("Escape");
    await wait(() => !find(".appearance:popover-open") && document.activeElement === appearance);
    reading.scrollTop = position;
    await frame();
    const previousProgress = progress();
    reading.scrollTop += 1;
    await wait(() => progress() > previousProgress);
    check(progress() - previousProgress < 1, "Progress updates between whole percentages");
    back().click();
    await wait(() => !back() && savedProgress.has(id));
    if (id === "6")
      check(
        savedProgress.get(id).blockId !== null,
        "Progress with text blocks keeps a block anchor",
      );
    else
      check(
        savedProgress.get(id).blockId === null,
        "Progress without text blocks uses the scroll fraction",
      );
    link(id).click();
    await wait(() => Math.abs(find(".reader-scroll")?.scrollTop - (position + 1)) < 3);
    find(".reader-scroll").scrollTop = find(".reader-scroll").scrollHeight;
    await wait(() => progress() === 100);
    back().click();
    await wait(() => !back());
  }
  link("8").click();
  await wait(() => progress() === 100);
  check(press("[") && !sidebarToggle("contents"), "Headingless article has no Contents action");
  back().click();
  await wait(() => !back());
  link(20).click();
  await wait(() => find(".reader-content p"));
  await document.fonts.ready;
  const viewport = find(".reader-scroll");
  check(
    press("[") && !sidebarToggle("contents"),
    "Headingless articles leave Contents unavailable",
  );
  check(
    document.activeElement === viewport,
    "Clicking an article focuses the viewport after loading",
  );
  viewport.scrollTop = 0;
  await wait(() => currentParagraph() === find(".reader-content p"));
  const beforeDown = currentParagraph();
  window.webkit.messageHandlers.key.postMessage("Down");
  await wait(() => currentParagraph() !== beforeDown);
  window.webkit.messageHandlers.key.postMessage("Up");
  await wait(() => currentParagraph() === beforeDown);
  check(
    find(".reader-content").querySelectorAll("p[data-reader-current]").length === 1 &&
      getComputedStyle(currentParagraph(), "::before").width === "3px",
    "Exactly one paragraph has a left-edge indicator",
  );
  check(
    document.activeElement === viewport && !hasOutline(viewport),
    "Paragraph navigation keeps the viewport focused and outline-free",
  );
  const beforeForwardScroll = viewport.scrollTop;
  const area = viewport.getBoundingClientRect();
  const margin = Math.min(72, area.height * 0.12);
  const forwardSafeTop = Math.max(area.top, toolbarShell().getBoundingClientRect().bottom) + margin;
  const paragraphs = [...viewport.querySelectorAll(".reader-content p")];
  while (
    paragraphs[paragraphs.indexOf(currentParagraph()) + 1].getBoundingClientRect().bottom <=
    area.bottom - margin
  )
    press("j");
  press("j");
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    await wait(
      () =>
        viewport.scrollTop > beforeForwardScroll &&
        currentParagraph().getBoundingClientRect().top > forwardSafeTop + 2,
    );
  }
  await wait(() => Math.abs(currentParagraph().getBoundingClientRect().top - forwardSafeTop) < 2);
  for (let i = 0; i < 12; i++) press("j");
  await wait(
    () =>
      viewport.getBoundingClientRect().bottom - currentParagraph().getBoundingClientRect().bottom >=
      40,
  );
  for (let i = 0; i < 6; i++) press("k");
  check(
    currentParagraph().getBoundingClientRect().top -
      toolbarShell().getBoundingClientRect().bottom >=
      40,
    "Reverse navigation leaves room below the toolbar",
  );
  const beforePageScroll = viewport.scrollTop;
  window.webkit.messageHandlers.key.postMessage("space");
  await wait(
    () =>
      viewport.scrollTop > beforePageScroll + viewport.clientHeight / 2 &&
      currentParagraph().getBoundingClientRect().top > viewport.getBoundingClientRect().top + 40 &&
      currentParagraph().getBoundingClientRect().top < viewport.getBoundingClientRect().bottom - 40,
  );
  window.webkit.messageHandlers.key.postMessage("Escape");
  await wait(() => !back() && document.activeElement === link(20));
  link(19).click();
  await wait(() => sidebarToggle("contents"));
  check(
    back().nextElementSibling === sidebarToggle("contents"),
    "Contents toggle follows the back button",
  );
  check(!find(".contents-panel"), "Contents starts closed");
  press("[");
  await wait(() => find(".contents-panel"));
  const contentsPanelRect = find(".contents-panel").getBoundingClientRect();
  check(
    Math.abs(contentsPanelRect.top) < 1 && Math.abs(contentsPanelRect.bottom - innerHeight) < 1,
    "Contents panel spans the full reader height",
  );
  if (wide) {
    check(
      contentsPanelRect.right <= find(".reader-toolbar-shell").getBoundingClientRect().left + 1,
      "The top bar shrinks beside the contents sidebar",
    );
  }
  const entries = find(".contents-panel").querySelectorAll(".contents-link");
  check(
    entries.length === 2 && [...entries].every((entry) => entry.textContent === "Setup"),
    "Contents lists duplicate and nested headings in document order",
  );
  check(
    entries[0].parentElement.style.paddingInlineStart !==
      entries[1].parentElement.style.paddingInlineStart,
    "Nested heading levels are indented",
  );
  check(document.activeElement === entries[0], "Contents opens on its first heading");
  press("k");
  check(document.activeElement === entries[0], "Sidebar navigation stops at the first item");
  press("j");
  check(document.activeElement === entries[1], "j moves to the next heading");
  press("ArrowUp");
  check(document.activeElement === entries[0], "Up moves to the previous heading");
  window.webkit.messageHandlers.key.postMessage("Down");
  await wait(() => document.activeElement === entries[1]);
  window.webkit.messageHandlers.key.postMessage("Return");
  await wait(
    () =>
      document.activeElement.matches("h3") &&
      document.activeElement.matches('[data-text-block="end"]'),
  );
  check(Boolean(find(".contents-panel")) === wide, "Jump dismisses Contents only in overlay mode");
  if (!wide) {
    press("[");
    await wait(() => find(".contents-panel"));
  }
  press("]");
  await wait(() => find(".highlight-panel"));
  check(
    document.activeElement === find(".highlight-panel"),
    "An unloaded sidebar focuses the sidebar",
  );
  await wait(() => resolveSidebarHighlights);
  const lastSetupStart = 5 + paragraph.length * 60;
  resolveSidebarHighlights([
    {
      id: "first-quote",
      startOffset: 0,
      endOffset: 5,
      exact: "Setup",
      prefix: "",
      suffix: "",
      selectedText: "First highlight",
      resolved: true,
    },
    {
      id: "broken-quote",
      startOffset: 999,
      endOffset: 1000,
      exact: "Missing passage",
      prefix: "",
      suffix: "",
      selectedText: "Unavailable highlight",
      resolved: false,
    },
    {
      id: "last-quote",
      startOffset: lastSetupStart,
      endOffset: lastSetupStart + 5,
      exact: "Setup",
      prefix: "",
      suffix: "",
      selectedText: "Last highlight",
      resolved: true,
    },
  ]);
  await wait(() => document.activeElement === button("First highlight"));
  check(
    find(".highlight-panel").textContent.includes("Passage unavailable"),
    "Unresolved highlights remain listed as unavailable",
  );
  press("ArrowDown");
  check(
    document.activeElement === button("Last highlight"),
    "Down skips unavailable highlights and row actions",
  );
  press("j");
  check(
    document.activeElement === button("Last highlight"),
    "Sidebar navigation stops at the last item",
  );
  press("k");
  check(
    document.activeElement === button("First highlight"),
    "k moves to the previous available highlight",
  );
  const both = innerWidth >= 1200;
  check(Boolean(find(".contents-panel")) === both, "Only wide windows dock both sidebars");
  if (both) {
    find(".contents-link").focus();
    press("Escape");
    await wait(() => !find(".contents-panel"));
    check(find(".highlight-panel"), "Escape dismisses the sidebar containing focus first");
    press("[");
    await wait(() => find(".contents-panel"));
    find(".reader-scroll").focus();
    press("Escape");
    await wait(() => !find(".contents-panel"));
    check(find(".highlight-panel"), "Escape dismisses the last opened sidebar from the article");
  }
  press("]");
  await wait(() => !find(".highlight-panel"));
  press("[");
  await wait(() => find(".contents-panel"));
  press("[");
  await wait(() => !find(".contents-panel") && document.activeElement === find(".reader-scroll"));
  find(".reader-scroll").scrollTop = 0;
  await frame();
  await wait(() => toolbarShell().dataset.retracted === "false");
  find(".reader-scroll").scrollTop = 80;
  await wait(() => toolbarShell().dataset.retracted === "true");
  const contentsTool = sidebarToggle("contents");
  contentsTool.focus();
  await wait(() => !isToolbarHidden());
  contentsTool.click();
  await wait(() => find(".contents-panel")?.contains(document.activeElement));
  press("[");
  await wait(() => !find(".contents-panel") && document.activeElement === find(".reader-scroll"));
  if (matchMedia("(hover: hover)").matches) await wait(isToolbarHidden);
  press("F11");
  await wait(() => fullscreen);
  press("[");
  await wait(() => find(".contents-panel")?.contains(document.activeElement));
  press("]");
  await wait(() => find(".highlight-panel")?.contains(document.activeElement));
  press("Escape");
  await wait(() => !find(".highlight-panel") && document.activeElement === find(".reader-scroll"));
  if (both) {
    press("Escape");
    await wait(() => !find(".contents-panel") && document.activeElement === find(".reader-scroll"));
  }
  check(fullscreen, "Escape dismisses sidebars before leaving fullscreen");
  press("]");
  await wait(() => find(".highlight-panel")?.contains(document.activeElement));
  check(
    document.activeElement === find('[data-highlight-row="first-quote"] .highlight-quote'),
    "Reopening Highlights focuses its first available item",
  );
  press("Delete", { ctrlKey: true });
  await wait(
    () =>
      !find('[data-highlight-row="first-quote"]') &&
      find('[data-highlight-row="last-quote"]') &&
      document.activeElement === find(".highlight-panel"),
  );
  check(
    find(".highlight-panel") && !find('[data-highlight-row="first-quote"]'),
    "Ctrl+Delete removes the focused highlight",
  );
  press("]");
  await wait(() => !find(".highlight-panel") && document.activeElement === find(".reader-scroll"));
  press("Escape");
  await wait(() => !fullscreen);
  press("Escape");
  await wait(() => !back() && document.activeElement === link(19));
  history.pushState(null, "", "/library");
  window.dispatchEvent(new PopStateEvent("popstate"));
  await wait(() => visible(pane) && !find(".reader-pane"));
  check(
    find(".collection-header h1").textContent === "Library",
    "The Library is also available at /library",
  );
  return innerWidth + "px passed";
})().then(
  (value) => window.webkit.messageHandlers.result.postMessage(value),
  (err) => window.webkit.messageHandlers.result.postMessage(String(err)),
);
