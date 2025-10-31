// content.js
(function() {
  'use strict';

  // Simple GUID generator (RFC4122 v4-like)
  function generateGuid() {
    // from https://stackoverflow.com/a/2117523
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
      var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }

  // Fast, simple FNV-1a 32-bit hash for strings
  function fnv1aHash(str) {
    var h = 0x811c9dc5; // FNV offset basis
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      // multiply by FNV prime 16777619 (32-bit)
      h = (h >>> 0) * 16777619 >>> 0;
    }
    // return as hex string
    return (h >>> 0).toString(16);
  }

  function wordCount(text) {
    if (!text) return 0;
    // simple split on whitespace
    var parts = text.trim().split(/\s+/);
    return parts.filter(function(p) { return p.length > 0; }).length;
  }

  // Return the concatenated text from direct child text nodes only (no descendant elements)
  function directChildText(el) {
    if (!el) return '';
    var texts = [];
    for (var i = 0; i < el.childNodes.length; i++) {
      var node = el.childNodes[i];
      if (node.nodeType === Node.TEXT_NODE) {
        var t = node.nodeValue.replace(/\u00A0/g, ' '); // replace &nbsp;
        texts.push(t);
      }
    }
    return texts.join(' ').trim();
  }

  // Config: only process paragraphs with more than this many words
  var WORD_COUNT_CUTOFF = 20;
  // Visual marker style (CSS string). Applied by adding the class 'p-guid-stored' to processed elements.
  var STORED_P_CLASS = 'p-guid-stored';
  var STORED_P_STYLE = '.' + STORED_P_CLASS + ' { outline: 4px solid red !important; }';

  // Which tags to process (lowercase). Add or remove tags as needed.
  var PROCESS_TAGS = ['p', 'li'];

  // Inject style once
  function injectStoredStyle() {
    try {
      if (!document.head) return;
      var existing = document.getElementById('p-guid-stored-style');
      if (existing) return;
      var style = document.createElement('style');
      style.id = 'p-guid-stored-style';
      style.appendChild(document.createTextNode(STORED_P_STYLE));
      document.head.appendChild(style);
    } catch (e) {
      // ignore
    }
  }

  function getPageKey(url) {
    // Use the full URL as the page key
    return url;
  }

  function saveRows(rows) {
    // rows is an array of objects: { pageUrl, guid, content, contentHash, wordCount }
    // We'll store under a single key 'p_guid_rows' which contains an array
    chrome.storage.local.get({ p_guid_rows: [] }, function(result) {
      var existing = result.p_guid_rows || [];
      existing = existing.concat(rows);
      chrome.storage.local.set({ p_guid_rows: existing }, function() {
        // no-op; background worker will process un-summarized rows periodically
      });
    });
  }

  // Notify background to kick processing for this page immediately
  function kickBackgroundForPage(pageUrl) {
    try {
      chrome.runtime.sendMessage({ type: 'kick_rows', pageUrl: pageUrl });
    } catch (e) {
      // ignore
    }
  }

  // Ask the background worker to summarize a row; update storage when a summary is returned
  function summarizeRow(row) {
    return new Promise(function(resolve) {
      try {
        chrome.runtime.sendMessage({ type: 'summarize', row: row }, function(response) {
          if (!response) {
            console.error('No response from background summarizer for', row.guid);
            resolve();
            return;
          }
          if (response.error) {
            console.error('Background summarizer error for', row.guid, response.error);
            resolve();
            return;
          }
          var summary = response.summary || null;
          if (summary) {
            chrome.storage.local.get({ p_guid_rows: [] }, function(result) {
              var arr = result.p_guid_rows || [];
              for (var i = 0; i < arr.length; i++) {
                if (arr[i].guid === row.guid) {
                  arr[i].summary = summary;
                  break;
                }
              }
              chrome.storage.local.set({ p_guid_rows: arr }, function() {
                resolve();
              });
            });
            return;
          }
          resolve();
        });
      } catch (e) {
        console.error('summarizeRow message failed', e);
        resolve();
      }
    });
  }

  // Get or create GUID for a given contentHash via p_guid_map in storage
  function getOrCreateGuidForHash(contentHash, callback) {
    chrome.storage.local.get({ p_guid_map: {} }, function(result) {
      var map = result.p_guid_map || {};
      if (map[contentHash]) {
        callback(map[contentHash]);
        return;
      }
      var guid = generateGuid();
      map[contentHash] = guid;
      chrome.storage.local.set({ p_guid_map: map }, function() {
        callback(guid);
      });
    });
  }

  function processParagraphs() {
    var pageUrl = location.href;
    var rows = [];
  // Gather elements for all configured tags
  var selector = PROCESS_TAGS.join(',');
  var ps = document.querySelectorAll(selector);
    var pending = 0;
    var toSave = [];

    function maybeFinish() {
      if (pending === 0 && toSave.length) {
        saveRows(toSave);
        try { kickBackgroundForPage(pageUrl); } catch (e) { /* ignore */ }
      }
    }

    for (var i = 0; i < ps.length; i++) {
      (function(p) {
        // Skip if already has data-guid
        var existing = p.getAttribute('data-p-guid');
        if (existing) return;

  // Use only direct child text nodes for content detection
  var content = directChildText(p) || '';
  var wc = wordCount(content);
        if (wc <= WORD_COUNT_CUTOFF) {
          // don't process short elements
          return;
        }
        var contentHash = fnv1aHash(content);

        pending++;
        getOrCreateGuidForHash(contentHash, function(guid) {
          try {
            p.setAttribute('data-p-guid', guid);
            p.id = 'p-guid-' + guid;
            // ensure style injected and mark element
            injectStoredStyle();
            p.classList.add(STORED_P_CLASS);
          } catch (e) {
            // ignore
          }

          toSave.push({ pageUrl: pageUrl, tag: p.tagName.toLowerCase(), guid: guid, content: content, contentHash: contentHash, wordCount: wc });
          pending--;
          maybeFinish();
        });
      })(ps[i]);
    }

    // In case there were no paragraphs or all already had GUIDs
    maybeFinish();
  }

  // Run once on load
  processParagraphs();

  // Observe DOM changes to catch dynamically added elements of configured tags
  var observer = new MutationObserver(function(mutations) {
    for (var m = 0; m < mutations.length; m++) {
      var mutation = mutations[m];
      if (mutation.addedNodes && mutation.addedNodes.length) {
        for (var n = 0; n < mutation.addedNodes.length; n++) {
          var node = mutation.addedNodes[n];
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          var tn = node.tagName && node.tagName.toLowerCase();
          if (tn && PROCESS_TAGS.indexOf(tn) !== -1) {
            processParagraphs();
            return; // bail early for this batch
          }
          // check inside the node for any matching tags
          for (var t = 0; t < PROCESS_TAGS.length; t++) {
            if (node.querySelector && node.querySelector(PROCESS_TAGS[t])) {
              processParagraphs();
              return;
            }
          }
        }
      }
    }
  });

  observer.observe(document.documentElement || document.body, { childList: true, subtree: true });

})();
