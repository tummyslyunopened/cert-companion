# P GUID Tagger (Chrome extension)

This small Chrome extension assigns GUIDs to every <p> element on pages matching a domain, stores the GUID as a data attribute and id, and persists rows into `chrome.storage.local`.

Files added:

- `manifest.json` - Manifest v3, content script injection for `*://*.example.com/*` (change to your domain)
- `content.js` - Content script: generates GUIDs, tags <p> elements with `data-p-guid` and `id`, saves rows to storage under `p_guid_rows`.

How to load in Chrome (Developer mode):

1. Open chrome://extensions
2. Enable "Developer mode"
3. Click "Load unpacked" and select this repository folder

Change the target domain:

Edit `manifest.json` and replace `*://*.example.com/*` with the domain you want to run on, e.g. `*://*.yourdomain.com/*` or `https://yourdomain.com/*`.

Storage format:

The extension stores an array under the `chrome.storage.local` key `p_guid_rows`. Each entry is an object:

{
  pageUrl: string,
  guid: string,
  content: string,
  contentHash: string, // fast FNV-1a hash of the content
  wordCount: number
}

Notes:

- The extension will skip paragraphs that already have `data-p-guid`.
- It observes DOM mutations to catch dynamically added paragraphs.
- This is a minimal example; consider deduping, indexing by guid, or using per-page keys for large data sets.

Additional storage:

- `p_guid_map` (chrome.storage.local) maps contentHash -> guid. This ensures that paragraphs with identical content reuse the same GUID.

Word-count cutoff:

- The content script only processes paragraphs with more than 20 words by default. The cutoff is defined in `content.js` as the constant `WORD_COUNT_CUTOFF` and can be adjusted if you want to include shorter paragraphs.

Direct text only:

- For list items and other elements, the script computes word count and hashes using only direct child text nodes (it ignores text inside descendant elements like buttons or spans). This prevents menu items composed of buttons/links from being counted based on their nested controls.

Visual marker:

- Processed paragraphs are given the CSS class `p-guid-stored` and a default style of a thick red outline (`outline: 4px solid red`). The CSS is injected by the content script; to change it, edit the `STORED_P_STYLE` constant in `content.js` or modify the `.p-guid-stored` rule using your own stylesheet or extension logic.
