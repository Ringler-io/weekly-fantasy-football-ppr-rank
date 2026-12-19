/* Weekly Fantasy Football PPR Rankings */
(function () {
  'use strict';

  var DATASET = 's_ppr_expert_consensus';
  var DEFAULT_SOURCE = 'FantasyPros Expert Consensus Rankings (ECR)';
  var DEFAULT_SOURCE_URL = 'https://www.fantasypros.com/nfl/rankings/qb.php?scoring=PPR';

  var POSITIONS = [
    { key: 'QB',  label: 'QB',  full: 'Quarterbacks',   emoji: '\uD83C\uDFAF' },
    { key: 'RB',  label: 'RB',  full: 'Running Backs',  emoji: '\uD83C\uDFC3' },
    { key: 'WR',  label: 'WR',  full: 'Wide Receivers', emoji: '\uD83E\uDDE4' },
    { key: 'TE',  label: 'TE',  full: 'Tight Ends',     emoji: '\uD83E\uDD1D' },
    { key: 'DST', label: 'DEF', full: 'Team Defenses',  emoji: '\uD83D\uDEE1\uFE0F' },
    { key: 'K',   label: 'K',   full: 'Kickers',        emoji: '\uD83E\uDDB5' }
  ];

  var tabsEl    = document.querySelector('.tabs-scroll');
  var panelEl   = document.getElementById('panel');
  var weeklineEl= document.getElementById('weekline');
  var weekPick  = document.getElementById('weekpick');
  var weekSelect= document.getElementById('weekSelect');
  var crewzone  = document.getElementById('crewzone');
  var asknote   = document.getElementById('asknote');
  var pendingEl = document.getElementById('pending');
  var stampEl   = document.getElementById('stamp');
  var formMsg   = document.getElementById('formMsg');
  var saveBtn   = document.getElementById('saveBtn');
  var fetchedEl = document.getElementById('fetchedline');
  var verifiedEl= document.getElementById('verifiedline');
  var sourceLink= document.getElementById('sourceLink');
  var footLink  = document.getElementById('footSourceLink');

  var crewRecords = [];   /* rows posted through the crew form (ringler collection) */
  var dsRows      = [];   /* rows from the FantasyPros dataset */
  var dsMeta      = null; /* source, fetched_at, week, season, status */
  var records     = [];   /* merged view */
  var curPos      = POSITIONS[0].key;
  var curWeek     = null;
  var fWeekEl     = null;
  var weekTouched = false;
  var loadError   = false;
  var isCrew      = !!(window.ringler && window.ringler.crew);

  /* ---------- helpers ---------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* Remove any bracket placeholder tokens (e.g. "[week number]") from text we display. */
  function plain(s) {
    var out = String(s == null ? '' : s);
    var prev;
    do { prev = out; out = out.replace(/\[[^\[\]]*\]/g, ''); } while (out !== prev);
    return out.replace(/\s{2,}/g, ' ').trim();
  }

  function normPos(p) {
    var s = String(p == null ? '' : p).toUpperCase().replace(/[^A-Z]/g, '');
    if (s === 'DEF' || s === 'DST' || s === 'D' || s === 'DEFENSE') return 'DST';
    if (s === 'QB' || s === 'RB' || s === 'WR' || s === 'TE' || s === 'K') return s;
    return s;
  }

  function denverDate(ms) {
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Denver', year: 'numeric', month: 'short', day: 'numeric'
      }).format(new Date(ms));
    } catch (e) {
      return new Date(ms).toLocaleDateString();
    }
  }

  function denverDateTime(ms) {
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Denver', month: 'short', day: 'numeric',
        hour: 'numeric', minute: '2-digit'
      }).format(new Date(ms));
    } catch (e) {
      return new Date(ms).toLocaleString();
    }
  }

  /* ---------- dataset normalising ---------- */

  function unwrap(raw) {
    if (raw && !Array.isArray(raw) && raw.data && typeof raw.data === 'object' && !raw.source && !raw.rows) {
      return raw.data;
    }
    return raw;
  }

  function rawRows(d) {
    if (Array.isArray(d)) return d;
    var r = d.rows || d.players || d.rankings || d.items || [];
    if (Array.isArray(r)) return r;
    if (r && typeof r === 'object') {
      var out = [];
      Object.keys(r).forEach(function (pos) {
        if (Array.isArray(r[pos])) {
          r[pos].forEach(function (row) {
            out.push(Object.assign({ position: pos }, row));
          });
        }
      });
      return out;
    }
    return [];
  }

  function normDataset(raw) {
    var d = unwrap(raw) || {};
    if (Array.isArray(d)) d = { rows: d };

    var fetchedAt = d.fetched_at || d.fetchedAt || d.fetched || d.date || null;
    var fetchedMs = null;
    if (typeof fetchedAt === 'number') fetchedMs = fetchedAt;
    else if (typeof fetchedAt === 'string' && fetchedAt) {
      var t = Date.parse(fetchedAt);
      if (!isNaN(t)) fetchedMs = t;
    }

    /* The dataset may carry the week/season only in its source title, e.g.
       "FantasyPros Week 15 (2026) PPR consensus rankings ...". */
    var title = String(d.source_title || d.title || d.source || '');
    var week = Number(d.week) > 0 ? Number(d.week) : 0;
    if (!week) {
      var wm = title.match(/Week\s+(\d+)/i);
      if (wm) week = parseInt(wm[1], 10) || 0;
    }
    var season = d.season || null;
    if (!season) {
      var sm = title.match(/\((\d{4})\)/);
      if (sm) season = sm[1];
    }

    var meta = {
      source: d.source || d.source_name || DEFAULT_SOURCE,
      sourceUrl: d.source_url || d.url || DEFAULT_SOURCE_URL,
      fetchedRaw: fetchedAt,
      fetchedMs: fetchedMs,
      week: week,
      season: season,
      status: d.status || '',
      reason: d.reason || '',
      verification: (d.verification && typeof d.verification === 'object') ? d.verification : null
    };

    var rows = [];
    rawRows(d).forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      var pos = normPos(r.position || r.pos);
      var player = r.player || r.name || '';
      if (!pos || !player) return;
      rows.push({
        _src: 'dataset',
        week: Number(r.week) > 0 ? Number(r.week) : meta.week,
        position: pos,
        rank: Number(r.rank) > 0 ? Number(r.rank) : 0,
        player: String(player),
        team: String(r.team || r.team_abbr || '').toUpperCase()
      });
    });

    return { meta: meta, rows: rows };
  }

  function datasetMissing() {
    return !dsRows.length;
  }

  /* ---------- merged records ---------- */

  function rebuildRecords() {
    var crewHas = {};
    crewRecords.forEach(function (r) {
      crewHas[Number(r.week) + '|' + normPos(r.position)] = true;
    });
    var merged = crewRecords.slice();
    dsRows.forEach(function (r) {
      if (crewHas[r.week + '|' + r.position]) return; /* crew list replaces the dataset list for that week/position */
      merged.push(r);
    });
    records = merged;
  }

  function weeks() {
    var seen = {};
    records.forEach(function (r) {
      var w = Number(r.week);
      if (w > 0) seen[w] = true;
    });
    return Object.keys(seen).map(Number).sort(function (a, b) { return b - a; });
  }

  function forWeek(week, pos) {
    return records.filter(function (r) {
      return Number(r.week) === Number(week) && normPos(r.position) === pos;
    }).sort(function (a, b) {
      return (Number(a.rank) || 999) - (Number(b.rank) || 999);
    });
  }

  function lastUpdated(week) {
    var t = 0;
    records.forEach(function (r) {
      if (Number(r.week) !== Number(week)) return;
      var d = Date.parse(r._updated || r._created || '');
      if (d > t) t = d;
    });
    return t;
  }

  /* ---------- rendering ---------- */

  function renderSource() {
    var meta = dsMeta || {};
    var srcUrl = meta.sourceUrl || DEFAULT_SOURCE_URL;
    if (sourceLink) {
      sourceLink.textContent = plain(meta.source || DEFAULT_SOURCE) || DEFAULT_SOURCE;
      sourceLink.href = srcUrl;
    }
    if (footLink) footLink.href = srcUrl;
    if (fetchedEl) {
      if (meta.fetchedMs) {
        fetchedEl.textContent = 'Fetched ' + denverDateTime(meta.fetchedMs) + ' (Mountain Time).';
      } else if (datasetMissing()) {
        fetchedEl.textContent = 'Fetched date: not available \u2014 data missing.';
      } else {
        fetchedEl.textContent = 'Fetched date: not given.';
      }
    }
    if (verifiedEl) {
      var v = meta.verification;
      if (v && Number(v.checked) > 0) {
        verifiedEl.hidden = false;
        verifiedEl.textContent = 'Partly verified \u2014 a spot check of ' + Number(v.checked) +
          ' rows against the FantasyPros pages confirmed ' + (Number(v.found) || 0) + '.';
      } else if (meta.status === 'partial') {
        verifiedEl.hidden = false;
        verifiedEl.textContent = 'Partly verified \u2014 only some rows were spot-checked against the source.';
      } else {
        verifiedEl.hidden = true;
        verifiedEl.textContent = '';
      }
    }
  }

  function renderTabs() {
    tabsEl.innerHTML = '';
    POSITIONS.forEach(function (p) {
      var n = curWeek ? forWeek(curWeek, p.key).length : 0;
      var b = document.createElement('button');
      b.className = 'tab';
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', p.key === curPos ? 'true' : 'false');
      b.innerHTML = '<span class="emoji" aria-hidden="true">' + p.emoji + '</span>' +
        '<span>' + p.label + '</span>' +
        (n ? '<span class="count">' + n + '</span>' : '');
      b.setAttribute('aria-label', p.full);
      b.addEventListener('click', function () {
        curPos = p.key;
        renderTabs();
        renderPanel();
        b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
      });
      tabsEl.appendChild(b);
    });
  }

  function weekLabel(w) {
    return w ? 'Week ' + w : 'This week';
  }

  function missingPlaceholder(label) {
    var wk = Number((dsMeta && dsMeta.week) || curWeek || 0);
    var lead = (wk > 0 && Math.floor(wk) === wk) ? 'Week ' + wk : 'This week\u2019s';
    return lead + ' FantasyPros PPR ' + esc(label) + ' rankings \u2014 rank, player, team';
  }

  function renderHeader() {
    if (loadError) {
      weeklineEl.textContent = 'Board unavailable right now';
      return;
    }
    if (!curWeek) {
      weeklineEl.textContent = 'This week\u2019s rankings aren\u2019t posted yet';
      stampEl.textContent = '';
      return;
    }
    var total = records.filter(function (r) { return Number(r.week) === Number(curWeek); }).length;
    weeklineEl.innerHTML = esc(weekLabel(curWeek)) +
      '<span class="dot" aria-hidden="true">&bull;</span>' + total + ' players ranked';
    var t = lastUpdated(curWeek);
    stampEl.textContent = t ? 'Board last updated ' + denverDateTime(t) + ' (Mountain Time)' : '';
  }

  function renderWeekPick() {
    var ws = weeks();
    if (ws.length < 2) { weekPick.hidden = true; return; }
    weekPick.hidden = false;
    weekSelect.innerHTML = '';
    ws.forEach(function (w) {
      var o = document.createElement('option');
      o.value = String(w);
      o.textContent = 'Week ' + w;
      if (Number(w) === Number(curWeek)) o.selected = true;
      weekSelect.appendChild(o);
    });
  }

  function renderPanel() {
    var p = POSITIONS.filter(function (x) { return x.key === curPos; })[0];

    if (loadError) {
      panelEl.innerHTML = '<div class="empty"><span class="big" aria-hidden="true">\uD83D\uDCF6</span>' +
        '<strong>Can\u2019t reach the board</strong>Check your signal and pull down to refresh.</div>';
      return;
    }

    var list = curWeek ? forWeek(curWeek, curPos) : [];
    var html = '<h2>' + esc(p.full) + '</h2>' +
      '<p class="sub">' + (curWeek ? esc(weekLabel(curWeek)) + ' &middot; ' : '') +
      'Expert consensus, PPR</p>';

    if (!list.length) {
      if (datasetMissing()) {
        html += '<div class="missing" role="note">' +
          '<span class="tag">Data missing</span>' +
          '<strong>' + esc(p.label) + ' rankings aren\u2019t available yet</strong>' +
          '<p>This week\u2019s FantasyPros expert consensus rankings couldn\u2019t be fetched automatically, ' +
          'so there is nothing to show here yet. Nothing on this page is made up.</p>' +
          '<p class="ph">' + missingPlaceholder(p.label) + '</p>' +
          '<p class="ph-note">' + (isCrew
            ? 'Use the \u201cUpdate the board\u201d form below to hand-enter this week\u2019s list.'
            : 'The owner or a helper will hand-enter this week\u2019s list here.') + '</p>' +
          '</div>';
      } else {
        html += '<div class="empty"><span class="big" aria-hidden="true">' + p.emoji + '</span>' +
          '<strong>No ' + esc(p.label) + ' list yet</strong>' +
          (curWeek ? 'Nothing posted for ' + esc(weekLabel(curWeek)) + ' in this spot.'
                   : 'The first week\u2019s rankings haven\u2019t been posted.') +
          '</div>';
      }
      panelEl.innerHTML = html;
      return;
    }

    html += '<ol class="board">';
    list.forEach(function (r, i) {
      var rank = Number(r.rank) || (i + 1);
      html += '<li' + (rank <= 3 ? ' class="top3"' : '') + '>' +
        '<span class="rk">' + rank + '</span>' +
        '<span class="who"><span class="nm">' + esc(r.player) + '</span>' +
        (r.team ? '<span class="tm">' + esc(r.team) + '</span>' : '') +
        '</span>' +
        (isCrew && r.id ? '<button class="del" type="button" data-id="' + esc(r.id) +
          '" aria-label="Remove ' + esc(r.player) + '">\u00d7</button>' : '') +
        '</li>';
    });
    html += '</ol>';
    panelEl.innerHTML = html;

    Array.prototype.forEach.call(panelEl.querySelectorAll('.del'), function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-id');
        var rec = crewRecords.filter(function (r) { return String(r.id) === id; })[0];
        if (!rec) return;
        if (!window.confirm('Remove ' + rec.player + ' from the board?')) return;
        btn.disabled = true;
        window.ringler.remove('rankings', id).then(function () {
          crewRecords = crewRecords.filter(function (r) { return String(r.id) !== id; });
          rebuildRecords();
          renderAll();
        }).catch(function () {
          btn.disabled = false;
          window.alert('Could not remove that player. Try again when you have signal.');
        });
      });
    });
  }

  function prefillWeek() {
    if (!isCrew || weekTouched || !fWeekEl || fWeekEl.value) return;
    var w = Number(dsMeta && dsMeta.week);
    if (w > 0 && Math.floor(w) === w) fWeekEl.value = String(w);
  }

  function renderAll() {
    rebuildRecords();
    var ws = weeks();
    if (!ws.length) curWeek = null;
    else if (ws.indexOf(Number(curWeek)) === -1) curWeek = ws[0];
    renderSource();
    renderHeader();
    renderWeekPick();
    renderTabs();
    renderPanel();
    prefillWeek();
  }

  /* ---------- loading ---------- */

  function fetchJson(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function missingMeta() {
    return {
      source: DEFAULT_SOURCE, sourceUrl: DEFAULT_SOURCE_URL,
      fetchedRaw: null, fetchedMs: null, week: 0, season: null,
      status: 'missing', reason: '', verification: null
    };
  }

  /* First load: the copy bundled with the page. */
  function loadLocalDataset() {
    return fetchJson('data/' + DATASET + '.json').then(function (raw) {
      var norm = normDataset(raw);
      if (!norm.rows.length) throw new Error('no rows');
      dsMeta = norm.meta;
      dsRows = norm.rows;
    }).catch(function () {
      dsMeta = missingMeta();
      dsRows = [];
    });
  }

  /* Then the live copy, so a refresh picks up new numbers with no rebuild. */
  function fetchLive() {
    var live;
    if (window.ringler && typeof window.ringler.dataset === 'function') {
      live = Promise.resolve().then(function () { return window.ringler.dataset(DATASET); });
    } else {
      live = fetchJson('/_ringler/dataset/' + DATASET);
    }
    return live.then(function (raw) {
      if (raw == null) throw new Error('empty');
      var norm = normDataset(raw);
      if (!norm.rows.length) throw new Error('no rows');
      dsMeta = norm.meta;
      dsRows = norm.rows;
      return true;
    }).catch(function () {
      return false;
    });
  }

  function loadCrew() {
    if (!window.ringler || typeof window.ringler.list !== 'function') {
      crewRecords = [];
      return Promise.resolve();
    }
    /* Wrapped so a synchronous throw or a slow SDK can never block the bundled board. */
    return Promise.resolve().then(function () {
      return window.ringler.list('rankings');
    }).then(function (res) {
      crewRecords = ((res && res.records) || []).map(function (r) {
        return Object.assign({}, r, { _src: 'crew', position: normPos(r.position) });
      });
    }).catch(function () {
      /* keep whatever crew lists we already had */
    });
  }

  function load() {
    /* Crew lists load alongside the bundled rankings and re-render when they arrive. */
    var crewP = loadCrew().then(function () { renderAll(); }).catch(function () {});
    return loadLocalDataset().then(function () {
      loadError = false;
      renderAll();
      fetchLive().then(function (ok) { if (ok) renderAll(); }).catch(function () {});
      return crewP;
    }).catch(function () {
      loadError = true;
      renderAll();
    });
  }

  /* ---------- entry parsing ---------- */

  function parseList(text) {
    var out = [];
    String(text).split(/\r?\n/).forEach(function (raw) {
      var s = raw.replace(/\s+/g, ' ').trim();
      if (!s) return;

      var rank = null;
      var rm = s.match(/^(\d{1,3})\s*[.)\]:\-]?\s+(.+)$/);
      if (!rm) rm = s.match(/^(\d{1,3})[.)\]:]\s*(.+)$/);
      if (rm) { rank = parseInt(rm[1], 10); s = rm[2].trim(); }

      var team = '';
      var tm = s.match(/[,\s]\(?([A-Za-z]{2,4})\)?\.?$/);
      if (tm && /^[A-Z]{2,4}$/.test(tm[1])) {
        var name = s.slice(0, tm.index).replace(/[,\s]+$/, '').trim();
        if (name) { team = tm[1].toUpperCase(); s = name; }
      }

      s = s.replace(/[,\s]+$/, '').trim();
      if (!s) return;
      out.push({ rank: rank, player: s, team: team });
    });

    var next = 0;
    out.forEach(function (r) {
      if (r.rank == null) r.rank = ++next;
      else next = r.rank;
    });
    return out;
  }

  /* ---------- crew form ---------- */

  function setupForm() {
    var fPos = document.getElementById('fPos');
    POSITIONS.forEach(function (p) {
      var o = document.createElement('option');
      o.value = p.key;
      o.textContent = p.full;
      fPos.appendChild(o);
    });
    fWeekEl = document.getElementById('fWeek');
    fWeekEl.addEventListener('input', function () { weekTouched = true; });

    document.getElementById('entryForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var week = parseInt(document.getElementById('fWeek').value, 10);
      var pos = fPos.value;
      var parsed = parseList(document.getElementById('fList').value);

      formMsg.className = 'formmsg';
      if (!(week >= 1 && week <= 22)) {
        formMsg.className = 'formmsg bad';
        formMsg.textContent = 'Enter a week number from 1 to 22.';
        return;
      }
      if (!parsed.length) {
        formMsg.className = 'formmsg bad';
        formMsg.textContent = 'Add at least one player, one per line.';
        return;
      }

      var old = crewRecords.filter(function (r) {
        return Number(r.week) === week && normPos(r.position) === pos;
      });
      if (old.length && !window.confirm(
        'Replace the ' + old.length + '-player list already saved for Week ' + week + ' ' + pos + '?')) return;

      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving\u2026';
      formMsg.textContent = '';

      var removals = old.filter(function (r) { return r.id; }).map(function (r) {
        return window.ringler.remove('rankings', r.id);
      });

      Promise.all(removals).then(function () {
        crewRecords = crewRecords.filter(function (r) {
          return !(Number(r.week) === week && normPos(r.position) === pos);
        });
        var chain = Promise.resolve();
        var queued = 0;
        parsed.forEach(function (r) {
          chain = chain.then(function () {
            var row = { week: week, position: pos, rank: r.rank, player: r.player, team: r.team, note: '' };
            return window.ringler.add('rankings', row).then(function (res) {
              if (res && res.queued) queued++;
              crewRecords.push(Object.assign({
                id: (res && res.id) || null,
                _created: new Date().toISOString(),
                _src: 'crew'
              }, row));
            });
          });
        });
        return chain.then(function () { return queued; });
      }).then(function (queued) {
        curWeek = week;
        curPos = pos;
        renderAll();
        formMsg.className = 'formmsg ok';
        formMsg.textContent = 'Saved ' + parsed.length + ' players for Week ' + week + ' ' + pos +
          (queued ? ' \u2014 ' + queued + ' waiting for signal.' : '.');
        document.getElementById('fList').value = '';
        document.getElementById('crewDetails').open = false;
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }).catch(function () {
        formMsg.className = 'formmsg bad';
        formMsg.textContent = 'Could not save that list. Try again in a moment.';
        load();
      }).then(function () {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save this list';
      });
    });
  }

  /* ---------- pending badge ---------- */

  function showPending(n) {
    if (n > 0) {
      pendingEl.hidden = false;
      pendingEl.textContent = n + (n === 1 ? ' change' : ' changes') + ' waiting for signal';
    } else {
      pendingEl.hidden = true;
    }
  }

  /* ---------- go ---------- */

  weekSelect.addEventListener('change', function () {
    curWeek = Number(weekSelect.value);
    renderHeader();
    renderTabs();
    renderPanel();
  });

  renderTabs();

  if (isCrew) {
    crewzone.hidden = false;
    setupForm();
  } else {
    asknote.hidden = false;
  }

  load();

  if (window.ringler && typeof window.ringler.on === 'function') {
    window.ringler.on('sync', function (e) {
      showPending(e && e.pending);
      load();
    });
  }
  if (window.ringler && typeof window.ringler.pending === 'function') {
    Promise.resolve(window.ringler.pending()).then(function (p) {
      showPending(typeof p === 'number' ? p : (p && p.pending));
    }).catch(function () {});
  }

  window.addEventListener('online', load);
})();
