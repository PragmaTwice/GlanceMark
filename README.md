# GlanceMark

A visual bookmark manager for Chrome. Find a saved video by its cover, or pause it on the frame you remember and keep that frame as the bookmark’s cover.

## Install locally

GlanceMark requires Chrome 116 or later. From a fresh checkout, run `fnm use`, `npm ci`, and `npm run build`. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select **dist/chrome**. Open **Bookmarks Manager** (`Ctrl+Shift+O` on Windows) to see your existing bookmarks.

Keep the unpacked directory at the same path when updating. Chrome associates an unpacked extension’s identity and local cover storage with its installation path.

## Using the library

- Browse Chrome’s folder tree, search titles and URLs, and switch between the grid and list. The scrollbar spans every matching bookmark immediately. Up to 1,000 matches get lightweight cards for all titles. Larger collections render only nearby rows. Covers load as cards approach the viewport in either mode.
- Drag a card beside another bookmark in the same folder to reorder it. The insertion line marks the drop position. Reordering switches the view to **Bookmark order** and saves the new order in Chrome.
- Drag a card onto a sidebar folder to move it. Hover over a collapsed folder to reveal its children. Use the card checkboxes or Ctrl-click (Cmd-click on Mac) to select several bookmarks, or Shift-click to select a range. Drag any selected card to move the group in its displayed order. **Move to folder** also works with a keyboard or touch screen.
- In the selection bar, **Open tabs** opens selected HTTP and HTTPS pages in the background. Opening 15 or more tabs asks for confirmation. **Delete** shows how many native bookmarks will be removed before you confirm. Their cached covers are removed as well.
- YouTube video links get thumbnails automatically. For other web pages, choose **Get cover** to grant access to that site. Some publishers serve images from a separate host and require another grant. **Retry cover** checks again after a failed request.
- In **Get cover**, choose **Use Chrome session for this site** to fill missing covers across that site's existing bookmarks, including bookmarks outside the current view. To change this later, open **Site cover settings** in any regular web bookmark's menu. Previously authorized sites start with this option off. If the site declines session access, GlanceMark pauses its requests. Check the site in Chrome, then return to the library to retry.
- To save a frame, visit the page and click the GlanceMark toolbar icon. **Use current view** saves the current viewport. **Bookmark & capture** also creates a native bookmark. When a URL has multiple bookmarks, select the one to update.
- **Screenshots** groups manually captured covers. Use the bookmark menu to edit, move, delete, or restore its automatic cover.
- Folders include bookmarks from their descendants. A search or type filter applies within the current folder or collection.

## Development

Use the Node version in `.node-version` with fnm. Chrome is the only browser dependency for the integration suite.

```sh
fnm use
npm ci
npm run dev
```

Load **dist/chrome** as an unpacked extension. The watcher rebuilds that directory after source changes. Click **Reload** on GlanceMark in `chrome://extensions` and refresh the manager tab to pick up a change.

| Command            | Purpose                                                    |
| ------------------ | ---------------------------------------------------------- |
| `npm run dev`      | Build the unpacked extension and watch source files        |
| `npm run format`   | Format the repository with Prettier                        |
| `npm run lint`     | Run ESLint                                                 |
| `npm test`         | Run the Node unit tests                                    |
| `npm run test:e2e` | Exercise the extension in a temporary Chrome profile       |
| `npm run check`    | Check formatting, lint, unit tests and the release build   |
| `npm run build`    | Produce `dist/chrome/` and `dist/glancemark-<version>.zip` |

The integration suite uses a recent desktop Chrome with DevTools extension automation. Set `CHROME_BIN` if the browser is installed in a custom location. It makes temporary bookmarks and serves local HTML and images. Its temporary manifest grants the test server’s loopback host. Chrome’s native permission confirmation can be checked manually by choosing **Get cover** on a new site.

## Repository layout

```text
src/
  manifest.json        Chrome Manifest V3 entry points and permissions
  _locales/en/         English UI and manifest strings
  assets/              Brand, icons and packaged artwork
  background/          Service worker, cover requests and tab capture
  offscreen/           Inert DOM parsing of page metadata
  pages/library/       Native bookmark manager override
  pages/popup/         Toolbar action for screenshots
  shared/              Bookmark model, IndexedDB and shared UI
scripts/               Node build and release tooling
tests/unit/            Pure bookmark-model tests
tests/e2e/             Chrome integration tests
```

## Data and permissions

Chrome is the source of truth for titles, folders and URLs. Cover images are compressed and cached in IndexedDB under the bookmark ID and its URL. Moving or renaming a bookmark preserves the image. Changing the URL invalidates it. Chrome can sync the underlying bookmarks. Screenshot covers stay in the browser profile where they were taken.

The extension reads public YouTube thumbnails from `i.ytimg.com`. Other hosts require individual access grants. Cover requests omit cookies by default. With a site's Chrome session enabled, Chrome may send eligible cookies when fetching the bookmark page and images on that exact origin (scheme, host and port). Images on other origins are fetched anonymously. GlanceMark stores the site preference locally and never reads cookie values. Turning the option off stops session backfill and keeps saved covers. Browser cookie rules, site verification, redirects, or missing share images can still prevent an automatic cover. Normal Chrome bookmarking triggers automatic cover lookup for supported or already-authorized sites. The toolbar action grants temporary access to capture the current page.

English strings use Chrome’s `i18n` API. To add a translation, create `src/_locales/<locale>/messages.json` with the same message keys and placeholders as the English catalog.

For a release, update the version in both `package.json` and `src/manifest.json`, refresh the lockfile, run the checks and integration suite, then build the versioned ZIP. Its root contains the extension manifest.
