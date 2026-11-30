"""Run after pnpm run build with Python, PyGObject, GTK3 and WebKitGTK 4.1."""
import os
import sys
import threading
from http.server import SimpleHTTPRequestHandler, HTTPServer
from pathlib import Path

os.environ.setdefault("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
os.environ.setdefault("WEBKIT_DISABLE_COMPOSITING_MODE", "1")

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gdk, GLib, Gtk, WebKit2

DIST = Path(__file__).resolve().parents[1] / "dist"


class Assets(SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=DIST)

    def do_GET(self):
        if self.path.startswith("/read/"):
            self.path = "/index.html"
        super().do_GET()

    def log_message(self, *args):
        pass


SCRIPT = """
const rows = Array.from({length: 50}, (_, i) => ({
  id: String(i), title: 'Article ' + i, url: 'https://example.test/' + i,
  createdAt: new Date().toISOString(), description: 'An excerpt. '.repeat(40), readingTime: 5
}));
const paragraph = 'A paragraph of sample prose for testing the width of the reading column. '.repeat(4);
const blocks = Array.from({length: 60}, (_, i) => ({
  id: String(i), type: 'paragraph', inlines: [{type:'text', text: paragraph}]
}));
blocks.push({id: 'code', type:'code', text: 'long_expression'.repeat(60)});
blocks[1].inlines = [{type:'text',text:'😀é',marks:['bold']},{type:'break'},{type:'link',text:'repeat',href:'https://example.test'}];
let savedHighlight;
let failSave = true;
let failDelete = true;
let listState = 'error';
window.__TAURI_INTERNALS__ = {invoke: async (cmd, args) => {
  if (cmd === 'list_articles') {
    if (listState === 'error') throw 'Library unavailable';
    return listState === 'empty' ? [] : rows;
  }
  if (cmd === 'save_article') {
    if (args.url !== 'https://example.test/20') throw 'Unexpected URL';
    listState = 'loaded';
    return rows[20];
  }
  if (cmd === 'list_highlights') return savedHighlight && args.articleId === '20' ? [savedHighlight] : [];
  if (cmd === 'create_highlight') {
    const {articleId, start, end} = args;
    if (articleId !== '20' || start.blockId !== '1' || start.offset !== 5 || end.blockId !== '2' || end.offset !== 1)
      throw 'Unexpected anchor ' + JSON.stringify(args);
    if (failSave) { failSave = false; throw 'Please retry'; }
    savedHighlight = {id:'mark',start,end,selectedText:'repeat\\n\\nA',spans:[
      {blockId:'1', start:5, end:11}, {blockId:'2', start:0, end:1}]};
    return savedHighlight;
  }
  if (cmd === 'delete_highlight') {
    if (args.highlightId !== 'mark' || args.articleId !== '20') throw 'Unexpected deletion';
    if (failDelete) { failDelete = false; throw 'Could not delete. Try again.'; }
    savedHighlight = null;
    return;
  }
  if (cmd === 'get_article') {
    const row = rows.find(row => row.id === args.id);
    if (!row || row.id === '24') throw 'Article not found';
    return {...row, document: row.id === '21' ? null : {blocks}, contentHtml:'<p>Legacy text</p>'};
  }
}};
(async () => {
  const find = selector => document.querySelector(selector);
  const frame = () => new Promise(requestAnimationFrame);
  const wait = async predicate => {
    const deadline = performance.now() + 4000;
    while (!predicate()) {
      if (performance.now() > deadline) throw Error('Timed out waiting for ' + predicate.toString() + ' at ' + innerWidth);
      await frame();
    }
  };
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const link = id => find('[data-article-id="' + id + '"]');
  const visible = element => !!element.getClientRects().length;
  const button = text => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text);
  const close = () => find('button[aria-label="Close article"]');
  const wide = innerWidth >= 960;
  await wait(() => button('Retry'));
  if (location.pathname !== '/') {
    await wait(() => find('article pre'));
    close().click();
    await wait(() => location.pathname === '/' && !close());
  }
  const pane = find('.library-pane');
  const reader = find('.reader-pane');
  const rail = find('.app-rail');
  const libraryLink = rail.querySelector('a[aria-label="Library"]');
  check(libraryLink.getAttribute('aria-current') === 'location', 'Library is current on home');
  check(visible(rail) && visible(pane) && visible(reader) === wide, 'Home pane visibility');
  const homeWidth = pane.offsetWidth;
  const readerLeft = reader.getBoundingClientRect().left;
  check(!wide || (homeWidth === 300 && readerLeft === 352), 'Desktop home geometry');
  listState = 'empty';
  button('Retry').click();
  await wait(() => button('Add your first article'));
  button('Add your first article').click();
  await wait(() => find('input'));
  const input = find('input');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'https://example.test/20');
  input.dispatchEvent(new Event('input', {bubbles:true}));
  await wait(() => !button('Save article').disabled);
  button('Save article').click();
  await wait(() => link(20) && !find('input'));
  const excerpt = link(20).querySelector('p:last-child');
  const lineHeight = parseFloat(getComputedStyle(excerpt).lineHeight);
  check(Math.abs(excerpt.offsetHeight - 2 * lineHeight) <= 1, 'Long descriptions occupy two lines');
  if ((innerWidth === 960 || innerWidth === 390) !== document.documentElement.classList.contains('dark')) {
    find('.theme-toggle').click();
    await frame();
  }
  link(20).click();
  await wait(() => find('article pre'));
  await document.fonts.ready;
  const prose = find('.reader-content p');
  const selection = getSelection();
  selection.selectAllChildren(prose);
  const selectionColor = getComputedStyle(prose, '::selection').backgroundColor;
  const dark = document.documentElement.classList.contains('dark');
  check(selection.toString().trim() === paragraph.trim(), 'Article paragraph is selected');
  check(selectionColor === (dark ? 'rgb(52, 94, 148)' : 'rgb(181, 214, 255)'),
        'Article selection uses its theme blue');
  selection.removeAllRanges();
  await frame();
  const anchor = find('[data-text-block="1"] a');
  anchor.scrollIntoView({block:'center'});
  find('.reader-scroll').focus({preventScroll:true});
  await frame();
  selection.setBaseAndExtent(find('[data-text-block="2"]').firstChild, 1, anchor.firstChild, 0);
  await wait(() => button('Highlight') && !button('Highlight').disabled);
  button('Highlight').click();
  await wait(() => find('[role="alert"]'));
  check(find('[role="alert"]').textContent === 'Please retry', 'Save failure is visible');
  check(!selection.isCollapsed, 'Failed save retains selection');
  window.webkit.messageHandlers.key.postMessage('Tab');
  await wait(() => document.activeElement === button('Highlight'));
  window.webkit.messageHandlers.key.postMessage('Return');
  await wait(() => find('article a mark') && !button('Highlight'));
  check(find('article a mark').textContent === 'repeat', 'Marked link keeps its text');
  close().click();
  await wait(() => !close());
  link(20).click();
  await wait(() => find('article a mark'));
  const mark = find('article mark');
  mark.scrollIntoView({block:'center'});
  await frame();
  selection.selectAllChildren(mark);
  await frame();
  check(!button('Highlight') && !find('.highlight-trash'), 'Selecting marked text shows no action');

  const contextClick = element => !element.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, button: 2,
    clientX: element.getBoundingClientRect().left + 1,
    clientY: element.getBoundingClientRect().top + 1,
  }));
  check(!contextClick(find('.reader-content p')), 'Plain text keeps its context menu');
  check(contextClick(mark), 'Saved mark handles the context menu');
  await wait(() => find('.highlight-trash'));
  check(!button('Highlight') && !selection.rangeCount, 'Trash replaces selection actions');
  window.webkit.messageHandlers.key.postMessage('Escape');
  await wait(() => !find('.highlight-trash'));
  check(document.activeElement === mark, 'Escape returns focus to the mark');

  button('Highlights').click();
  await wait(() => find('.highlight-panel'));
  check(!visible(pane) && !visible(rail), 'Highlights panel tucks away library');
  find('.highlight-quote').click();
  check(document.activeElement.matches('mark'), 'Jump focuses marked text');
  if (!wide) {
    await wait(() => !find('.highlight-panel'));
    button('Highlights').click();
    await wait(() => find('.highlight-panel'));
  }
  find('[aria-label="Close highlights"]').click();
  await wait(() => !find('.highlight-panel'));
  const nextMark = find('[data-text-block="2"] mark');
  nextMark.scrollIntoView({block:'center'});
  await frame();
  check(contextClick(nextMark), 'Any fragment of a highlight opens its trash action');
  await wait(() => find('.highlight-trash'));
  const trash = find('.highlight-trash');
  trash.click();
  await wait(() => find('.highlight-feedback')?.textContent === 'Could not delete. Try again.');
  check(find('mark') && find('.highlight-trash') === trash, 'Delete failure keeps the mark and allows retry');
  trash.click();
  await wait(() => !find('mark') && !find('.highlight-trash'));
  button('Highlights').click();
  await wait(() => find('.highlight-panel')?.textContent.includes('No highlights yet.'));
  find('[aria-label="Close highlights"]').click();
  await wait(() => !find('.highlight-panel'));
  const scroll = find('.reader-scroll');
  check(libraryLink.getAttribute('aria-current') === 'location' && link(20).getAttribute('aria-current') === 'page',
        'Library and selected article are both current');
  check(getComputedStyle(libraryLink).backgroundColor !== getComputedStyle(rail).backgroundColor,
        'Current library icon stands out from the rail');
  check(find('.reader-pane') === reader && find('.library-pane') === pane, 'Stable workspace panes');
  check(visible(pane) === wide, 'Responsive list visibility');
  check(!wide || (pane.offsetWidth === homeWidth && reader.getBoundingClientRect().left === readerLeft), 'Opening preserves pane widths');
  check(scroll.scrollWidth === scroll.clientWidth, 'Wide code contained within article');
  scroll.scrollTop = scroll.scrollHeight;
  check(scroll.scrollTop > 0 && close().getBoundingClientRect().top >= 0, 'Navigation at article end');
  if (wide) {
    const top = find('article pre').getBoundingClientRect().top;
    const focus = find('[aria-pressed]');
    const toolbarGap = () => focus.getBoundingClientRect().left - close().getBoundingClientRect().right;
    check(toolbarGap() >= 0 && toolbarGap() <= 8, 'Focus sits beside Close');
    focus.click();
    await wait(() => !visible(pane));
    check(toolbarGap() >= 0 && toolbarGap() <= 8, 'Exit focus sits beside Close');
    check(Math.abs(find('article pre').getBoundingClientRect().top - top) < 2, 'Passage retained');
    check(!visible(rail) && !button('Show library'), 'Focus hides library controls');
    focus.focus();
    window.webkit.messageHandlers.key.postMessage('Return');
    await wait(() => visible(pane));
    check(Math.abs(find('article pre').getBoundingClientRect().top - top) < 2, 'Exit focus retains passage');
    link(21).click();
    await wait(() => find('article')?.textContent.includes('Legacy text'));
    check(!find('.reader-scroll').scrollTop && !button('Highlights'), 'Legacy article opens at its beginning');
    button('Focus').click();
    await wait(() => !visible(pane));
    check(link(21).getAttribute('aria-current') === 'page', 'Selected row');
  }
  const selected = wide ? 21 : 20;
  close().focus();
  window.webkit.messageHandlers.key.postMessage('Return');
  await wait(() => location.pathname === '/' && document.activeElement === link(selected));
  check(visible(rail) && visible(pane) && visible(reader) === wide && !close(), 'Close clears reader');
  check(pane.offsetWidth === homeWidth && reader.getBoundingClientRect().left === readerLeft, 'Close restores home geometry');
  const bounds = link(selected).getBoundingClientRect();
  check(bounds.top >= -1 && bounds.bottom <= innerHeight + 1, `Selected row visible in overview (${bounds.top}, ${bounds.bottom} of ${innerHeight}, list ${find('.library-scroll').scrollTop})`);
  history.back();
  await wait(() => find('article'));
  history.forward();
  await wait(() => location.pathname === '/' && !find('article'));
  link(24).click();
  await wait(() => find('.reader-page')?.textContent.includes('Article not found'));
  close().click();
  await wait(() => location.pathname === '/' && !close());
  return innerWidth + 'px passed';
})().then(value => window.webkit.messageHandlers.result.postMessage(value),
          err => window.webkit.messageHandlers.result.postMessage(String(err)));
"""


def run(url, width):
    result = []
    manager = WebKit2.UserContentManager()
    manager.register_script_message_handler("result")

    def report(_, message):
        result.append(message.get_js_value().to_string())
        Gtk.main_quit()

    manager.connect("script-message-received::result", report)
    manager.add_script(WebKit2.UserScript.new(
        SCRIPT, WebKit2.UserContentInjectedFrames.TOP_FRAME,
        WebKit2.UserScriptInjectionTime.START, None, None))
    view = WebKit2.WebView.new_with_user_content_manager(manager)
    def send_key(_, message):
        key = message.get_js_value().to_string()
        for kind in (Gdk.EventType.KEY_PRESS, Gdk.EventType.KEY_RELEASE):
            event = Gdk.Event.new(kind)
            event.window = view.get_window()
            event.keyval = Gdk.keyval_from_name(key)
            event.set_device(view.get_display().get_default_seat().get_keyboard())
            view.event(event)

    manager.register_script_message_handler("key")
    manager.connect("script-message-received::key", send_key)
    window = Gtk.OffscreenWindow()
    window.set_default_size(width, 760)
    window.add(view)
    window.show_all()
    view.load_uri(url if width in (960, 390) else url + 'read/20')
    deadline = GLib.timeout_add_seconds(12, lambda: Gtk.main_quit())
    Gtk.main()
    if result:
        GLib.source_remove(deadline)
    window.destroy()
    print(result[0] if result else f"{width}px timed out", flush=True)
    return result == [f"{width}px passed"]


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", 0), Assets) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}/"
        sys.exit(0 if all(run(url, width) for width in (1100, 960, 959, 390)) else 1)
