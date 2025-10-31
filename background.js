// background.js
// Service worker that performs summarization fetches on behalf of content scripts
self.addEventListener('install', function() {
  // noop
});

self.addEventListener('activate', function() {
  // schedule periodic alarm (every 1 minute) to process unsummarized rows
  try {
    chrome.alarms.create('process-unsummarized', { periodInMinutes: 1 });
  } catch (e) {
    // ignore if alarms permission missing
  }
});

chrome.runtime.onMessage.addListener(function(message, sender, sendResponse) {
  if (!message) return;
  if (message.type === 'summarize' && message.row) {
    var row = message.row;
  var url = 'https://cert-companion.2wu.me/summarize';
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ guid: row.guid, content: row.content, pageUrl: row.pageUrl, tag: row.tag })
  }).then(function(resp) {
    if (!resp.ok) throw new Error('Summarizer returned ' + resp.status);
    return resp.json();
  }).then(function(json) {
    sendResponse({ summary: json && json.summary ? json.summary : null });
  }).catch(function(err) {
    console.error('Background summarization error for', row.guid, err);
    sendResponse({ error: String(err) });
  });
  }
  // Indicate we'll respond asynchronously
  return true;
});

// Track recent pages (in-memory) to prioritize during alarm processing
var recentPages = []; // most-recent-first
var RECENT_PAGES_MAX = 10;
var isProcessing = false;

function addRecentPage(url) {
  if (!url) return;
  var idx = recentPages.indexOf(url);
  if (idx !== -1) recentPages.splice(idx, 1);
  recentPages.unshift(url);
  if (recentPages.length > RECENT_PAGES_MAX) recentPages.length = RECENT_PAGES_MAX;
}

// Handle 'kick_rows' messages to immediately process rows, prioritizing the provided pageUrl
chrome.runtime.onMessage.addListener(function(message, sender, sendResponse) {
  if (!message) return;
  if (message.type === 'kick_rows' && message.pageUrl) {
    try { addRecentPage(message.pageUrl); } catch (e) {}
    // kick processing now, prioritizing this page
    processUnsummarized(message.pageUrl);
  }
});

// Summarize a single row (used by alarms processor)
function fetchSummaryForRow(row) {
  var url = 'https://cert-companion.2wu.me/summarize';
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ guid: row.guid, content: row.content, pageUrl: row.pageUrl, tag: row.tag })
  }).then(function(resp) {
    if (!resp.ok) throw new Error('Summarizer returned ' + resp.status);
    return resp.json();
  }).then(function(json) {
    return json && json.summary ? json.summary : null;
  });
}

// Process unsummarized rows sequentially
function processUnsummarized(prioritizePage) {
  if (isProcessing) return;
  isProcessing = true;
  chrome.storage.local.get({ p_guid_rows: [] }, function(result) {
    var arr = result.p_guid_rows || [];
    var uns = [];
    for (var i = 0; i < arr.length; i++) {
      if (!arr[i].summary) uns.push(arr[i]);
    }
    if (!uns.length) { isProcessing = false; return; }

    // Build priority order using prioritizePage and recentPages
    var priorityMap = {};
    if (prioritizePage) priorityMap[prioritizePage] = 0;
    for (var r = 0; r < recentPages.length; r++) {
      if (priorityMap[recentPages[r]] === undefined) priorityMap[recentPages[r]] = r + 1;
    }

    // Sort uns so lower priorityMap value comes first; undefined => large number
    uns.sort(function(a, b) {
      var pa = priorityMap[a.pageUrl];
      var pb = priorityMap[b.pageUrl];
      if (pa === undefined) pa = 9999;
      if (pb === undefined) pb = 9999;
      return pa - pb;
    });

    // process sequentially
    (function next(j) {
      if (j >= uns.length) { isProcessing = false; return; }
      var row = uns[j];
      fetchSummaryForRow(row).then(function(summary) {
        if (summary) {
          // attach summary to the matching stored row
          chrome.storage.local.get({ p_guid_rows: [] }, function(r2) {
            var a2 = r2.p_guid_rows || [];
            for (var k = 0; k < a2.length; k++) {
              if (a2[k].guid === row.guid) {
                a2[k].summary = summary;
                break;
              }
            }
            chrome.storage.local.set({ p_guid_rows: a2 }, function() {
              // continue
              next(j+1);
            });
          });
        } else {
          // no summary returned; continue
          next(j+1);
        }
      }).catch(function(err) {
        console.error('Error summarizing row', row.guid, err);
        // proceed to next despite errors
        next(j+1);
      });
    })(0);
  });
}

// Alarms listener
chrome.alarms.onAlarm.addListener(function(alarm) {
  if (alarm && alarm.name === 'process-unsummarized') {
    processUnsummarized();
  }
});
