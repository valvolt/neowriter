// Neo Writer - client app
//
// Responsibilities:
// - Render markdown with marked -> HTML
// - Post-process text nodes to replace arrow sequences (but not inside code/pre)
// - Render mermaid diagrams from fenced ```mermaid blocks
// - Full-story preview: renders all tiles concatenated in order (when editing tiles)
// - Single-highlight preview: renders only the active highlight (when editing highlights)
// - Scroll preview to cursor position when typing
// - Binder UI: stories contain tiles and highlights sections
// - Drag-and-drop tile reordering (not for highlights)
(() => {
  // Apply dark mode immediately to avoid flash of light theme
  if (localStorage.getItem('neowriter-dark') === '1') document.body.classList.add('dark');

  const api = (path, opts = {}) => {
    opts.headers = { 'X-Requested-With': 'XMLHttpRequest', ...opts.headers };
    return fetch(path, opts).then(r => r.json());
  };
  const $ = id => document.getElementById(id);

  const storyListEl = $('story-list');
  const binderEl = $('binder');
  const binderStoryName = $('binder-story-name');
  const binderTilesList = $('binder-tiles-list');
  const binderHighlightsList = $('binder-highlights-list');
  const binderTodoEntry = $('binder-todo-entry');
  const todoCountBadge = $('todo-count-badge');
  const globalTodoSection = $('global-todo-section');
  const globalTodoEntry = $('global-todo-entry');
  const globalTodoCountBadge = $('global-todo-count-badge');
  const btnBack = $('btn-back');
  const btnAddTile = $('btn-add-tile');
  const btnAddHighlight = $('btn-add-highlight');
  const editor = $('editor');
  const preview = $('preview');
  const stats = $('stats');
  const wordGoalArea  = $('word-goal-area');
  const wordGoalLabel = $('word-goal-label');
  const wordGoalInput = $('word-goal-input');
  const wordTargetFill = $('word-target-fill');
  const btnNew = $('btn-new');
  const currentName = $('current-name');
  const openStoryEl = $('open-story-name');
  const userInfoEl = $('user-info');
  const filterInputEl = $('filter-input');
  const filterClearEl = $('filter-clear');

  // --- User info + pseudonym UI ---
  let userPseudonym = null; // loaded from server below

  function buildUserInfoUI() {
    if (!userInfoEl) return;
    userInfoEl.innerHTML = '';

    const displayName = userPseudonym || window.username || 'anonymous';

    const nameSpan = document.createElement('span');
    nameSpan.textContent = displayName;
    nameSpan.style.cssText = 'overflow:hidden; text-overflow:ellipsis; white-space:nowrap; cursor:pointer; text-decoration:underline dotted; text-underline-offset:2px;';
    nameSpan.title = 'Click to set pseudonym';
    userInfoEl.appendChild(nameSpan);

    if (!window.local_mode) {
      const logoutBtn = document.createElement('button');
      logoutBtn.textContent = 'Logout';
      logoutBtn.style.cssText = 'font-size:0.75rem; padding:3px 10px; border:1px solid #ccc; border-radius:4px; background:#fff; color:#333; cursor:pointer; flex-shrink:0;';
      logoutBtn.addEventListener('click', () => { window.location.href = '/logout'; });
      userInfoEl.appendChild(logoutBtn);

      api('/api/storage').then(data => {
        if (!data || data.quota === null) return;
        const usedMB  = (data.used  / (1024 * 1024)).toFixed(1);
        const quotaMB = (data.quota / (1024 * 1024)).toFixed(0);
        const pct = data.used / data.quota;
        const color = pct >= 0.9 ? '#c62828' : pct >= 0.7 ? '#e65100' : '#888';
        const quotaDiv = document.createElement('div');
        quotaDiv.style.cssText = `font-size:0.7rem; color:${color}; margin-top:2px; white-space:nowrap;`;
        quotaDiv.textContent = `${usedMB} / ${quotaMB} MB`;
        userInfoEl.appendChild(quotaDiv);
      }).catch(() => {});
    }

    nameSpan.addEventListener('click', openPseudonymEditor);
  }

  function openPseudonymEditor() {
    if (!userInfoEl) return;
    userInfoEl.innerHTML = '';

    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 15;
    input.placeholder = 'Pseudonym (A-Z, a-z, 0-9)';
    input.value = userPseudonym || '';
    input.style.cssText = 'font-size:0.8rem; padding:2px 6px; border:1px solid #ccc; border-radius:4px; width:130px; outline:none;';

    const errSpan = document.createElement('span');
    errSpan.style.cssText = 'font-size:0.75rem; color:#c00; margin-left:4px;';

    const saveBtn = document.createElement('button');
    saveBtn.textContent = 'Save';
    saveBtn.style.cssText = 'font-size:0.75rem; padding:2px 8px; border:1px solid #2b7cff; border-radius:4px; background:#2b7cff; color:#fff; cursor:pointer; flex-shrink:0;';

    const clearBtn = document.createElement('button');
    clearBtn.textContent = '✕';
    clearBtn.title = 'Remove pseudonym';
    clearBtn.style.cssText = 'font-size:0.75rem; padding:2px 6px; border:1px solid #ccc; border-radius:4px; background:#fff; color:#666; cursor:pointer; flex-shrink:0;';

    const cancelBtn = document.createElement('button');
    cancelBtn.textContent = 'Cancel';
    cancelBtn.style.cssText = 'font-size:0.75rem; padding:2px 6px; border:1px solid #ccc; border-radius:4px; background:#fff; color:#333; cursor:pointer; flex-shrink:0;';

    userInfoEl.appendChild(input);
    userInfoEl.appendChild(errSpan);
    userInfoEl.appendChild(saveBtn);
    if (userPseudonym) userInfoEl.appendChild(clearBtn);
    userInfoEl.appendChild(cancelBtn);
    input.focus();
    input.select();

    saveBtn.addEventListener('click', async () => {
      const val = input.value.trim();
      if (val === '') {
        try {
          await api('/api/pseudonym', { method: 'DELETE' });
          userPseudonym = null;
          buildUserInfoUI();
        } catch (e) { errSpan.textContent = 'Error removing'; }
        return;
      }
      if (!/^[A-Za-z0-9]{1,15}$/.test(val)) {
        errSpan.textContent = '1–15 alphanumeric chars';
        return;
      }
      try {
        const res = await api('/api/pseudonym', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pseudonym: val })
        });
        if (res.error === 'taken') { errSpan.textContent = 'Already taken'; return; }
        if (res.error) { errSpan.textContent = res.error; return; }
        userPseudonym = res.pseudonym;
        buildUserInfoUI();
      } catch (e) { errSpan.textContent = 'Error saving'; }
    });

    clearBtn.addEventListener('click', async () => {
      try {
        await api('/api/pseudonym', { method: 'DELETE' });
        userPseudonym = null;
        buildUserInfoUI();
      } catch (e) { errSpan.textContent = 'Error removing'; }
    });

    cancelBtn.addEventListener('click', buildUserInfoUI);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveBtn.click();
      if (e.key === 'Escape') buildUserInfoUI();
    });
  }

  // Load pseudonym then build UI
  api('/api/pseudonym').then(data => {
    userPseudonym = data.pseudonym || null;
    buildUserInfoUI();
  }).catch(() => buildUserInfoUI());

  // Show "← Published" button
  const btnDiscover = $('btn-discover');
  if (btnDiscover) {
    btnDiscover.style.display = '';
    btnDiscover.addEventListener('click', () => { window.location.href = '/discover'; });
  }

  // Initial editor state
  if (editor) {
    editor.disabled = true;
    editor.placeholder = 'create or open a story';
  }
  if (openStoryEl) openStoryEl.textContent = '';

  let currentStoryId = null;
  let currentStoryName = null;
  let currentWordTarget = 0;
  let cachedStoryList = [];

  // Filter state: filterQuery is the active search string; filterResults is the last
  // server response (array of {id, name, matchingTiles, matchingHighlights}) or null
  // when no filter is active.
  let filterQuery = '';
  let filterResults = null;

  // Global todo active state (on story list page)
  let globalTodoActive = false;

  // Editing mode: 'tile' or 'highlight'
  let editMode = null;
  let currentTileFilename = null;
  let currentHighlightFilename = null;

  let saveTimer = null;
  let saveInFlight = false;

  // Full-story rendering state
  let tilesOrder = [];
  let tilesCache = {};
  let tileTagsCache = {};
  // Display names cache: filename -> display name (from server)
  let tileNamesCache = {};
  let highlightNamesCache = {};

  // Highlights list (sorted alphabetically, fetched from server)
  let highlightsList = [];

  // Highlights sort mode: 'alpha', 'most', 'least'
  let highlightsSortMode = 'alpha';
  const highlightsSortEl = $('highlights-sort');

  // Bubble keyword: when set, highlights with this keyword float to top
  let highlightsBubbleKeyword = null;

  // Toggle for highlight rendering in preview
  let highlightsRenderEnabled = true;
  const toggleHighlightsEl = $('toggle-highlights');
  const btnExportStory = $('btn-export-story');
  const exportBtnWrap  = $('export-btn-wrap');
  const exportDropdown = $('export-dropdown');
  const exportOptZip   = $('export-opt-zip');
  const exportOptPdf   = $('export-opt-pdf');
  const btnImport = $('btn-import');
  const btnImportBinder = $('btn-import-binder');
  const importFileInput = $('import-file-input');
  const btnDarkMode = $('btn-dark-mode');
  if (btnDarkMode) {
    btnDarkMode.textContent = document.body.classList.contains('dark') ? '☀️' : '🌙';
    btnDarkMode.addEventListener('click', () => {
      const isDark = document.body.classList.toggle('dark');
      localStorage.setItem('neowriter-dark', isDark ? '1' : '0');
      btnDarkMode.textContent = isDark ? '☀️' : '🌙';
    });
  }

  // Publish toggle
  const togglePublishEl = $('toggle-publish');
  let storyPublished = false;

  // --- Utilities ---

  function updateWordGoalLabel() {
    if (!wordGoalLabel) return;
    const full = getFullStoryText();
    const totalWords = full.trim() ? full.trim().split(/\s+/).length : 0;
    if (currentWordTarget > 0) {
      const pct = Math.floor(totalWords / currentWordTarget * 100);
      wordGoalLabel.textContent = `✏ Goal: ${currentWordTarget.toLocaleString()} (${pct} %)`;
      wordGoalLabel.style.color = pct >= 100 ? '#43a047' : pct >= 75 ? '#66bb6a' : pct >= 50 ? '#ffa726' : '#aaa';
    } else {
      wordGoalLabel.textContent = '\u270f Goal: \u2014';
      wordGoalLabel.style.color = '#bbb';
    }
  }

  function updateStats(text) {
    const chars = text.length;
    const words = text.trim().length ? text.trim().split(/\s+/).length : 0;

    const fullStoryText = getFullStoryText();
    const totalChars = fullStoryText.length;
    const totalWords = fullStoryText.trim().length
      ? fullStoryText.trim().split(/\s+/).length
      : 0;

    stats.textContent = `Words: ${words}/${totalWords} \u2014 Chars: ${chars}/${totalChars} \u2014 Pages: ${Math.round(words/300)}/${Math.round(totalWords/300)}`;

    if (currentWordTarget > 0 && wordTargetFill) {
      const pct = Math.floor(totalWords / currentWordTarget * 100);
      wordTargetFill.style.width = Math.min(100, pct) + '%';
      wordTargetFill.style.background = pct >= 100 ? '#43a047' : pct >= 75 ? '#66bb6a' : pct >= 50 ? '#ffa726' : '#4a90e2';
      wordTargetFill.style.display = 'block';
    } else if (wordTargetFill) {
      wordTargetFill.style.display = 'none';
    }
    updateWordGoalLabel();
  }

  function initMermaidIfPresent() {
    if (typeof mermaid === 'undefined') return;
    try {
      mermaid.initialize && mermaid.initialize({ startOnLoad: false, securityLevel: 'antiscript' });
    } catch (e) {
      console.warn('mermaid.initialize failed', e);
    }
  }
  initMermaidIfPresent();

  function decodeHtmlEntities(html) {
    const tmp = document.createElement('textarea');
    tmp.innerHTML = html;
    return tmp.value;
  }

  // renders arrows and dice
  function replaceElementsInContainer(container) {
    if (!container) return;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null, false);
    let node;
    while ((node = walker.nextNode())) {
      if (!node.parentElement) continue;
      const skip = node.parentElement.closest && node.parentElement.closest('code, pre');
      if (skip) continue;
      node.nodeValue = node.nodeValue
        .replace(/<-->|<-->/g, '\u2194')
        .replace(/-->|-->/g, '\u2192')
        .replace(/<--|<--/g, '\u2190')
        .replace(/<==>|<==>/g, '\u21D4')
        .replace(/==>|==>/g, '\u21D2')
        .replace(/<==|<==/g, '\u21D0')
        .replace(/\[\.\]|\[\.\]/g, '⚀')
        .replace(/\[\.\.\]|\[\.\.\]/g, '⚁')
        .replace(/\[\.\.\.\]|\[\.\.\.\]/g, '⚂')
        .replace(/\[\.\.\.\.\]|\[\.\.\.\.\]/g, '⚃')
        .replace(/\[\.\.\.\.\.\]|\[\.\.\.\.\.\]/g, '⚄')
        .replace(/\[\.\.\.\.\.\.\]|\[\.\.\.\.\.\.\]/g, '⚅');
    }
  }

  async function renderMermaidDiagrams(container) {
    if (!container || typeof mermaid === 'undefined') return;
    const codeBlocks = container.querySelectorAll('pre code.language-mermaid, code.language-mermaid');
    if (!codeBlocks || codeBlocks.length === 0) return;

    codeBlocks.forEach((code) => {
      const pre = code.closest('pre') || code.parentElement;
      if (!pre || !pre.parentNode) return;
      let diagramText = (code.textContent || '').trim();
      if (!diagramText) diagramText = decodeHtmlEntities(code.innerHTML || '').trim();
      if (!diagramText) return;

      const mermaidDiv = document.createElement('div');
      mermaidDiv.className = 'mermaid';
      mermaidDiv.textContent = diagramText;
      pre.parentNode.replaceChild(mermaidDiv, pre);
    });

    try {
      await mermaid.run({ nodes: Array.from(container.querySelectorAll('.mermaid')) });
    } catch (e) {
      console.error('mermaid render failed', e);
    }
  }

  // Configure marked: open links in new tab + sanitize raw HTML
  if (typeof marked !== 'undefined') {
    marked.use({
      extensions: [{
        name: 'underline',
        level: 'inline',
        start(src) { return src.indexOf('++'); },
        tokenizer(src) {
          const match = src.match(/^\+\+(.+?)\+\+/);
          if (match) {
            return { type: 'underline', raw: match[0], tokens: this.lexer.inlineTokens(match[1]) };
          }
        },
        renderer(token) {
          return `<u>${this.parser.parseInline(token.tokens)}</u>`;
        }
      }, {
        name: 'warn-icon',
        level: 'inline',
        start(src) { return src.indexOf('/!\\'); },
        tokenizer(src) {
          if (src.startsWith('/!\\')) return { type: 'warn-icon', raw: '/!\\' };
        },
        renderer() { return '⚠️'; }
      }, {
        name: 'arrow-icon',
        level: 'inline',
        start(src) { return src.indexOf('/->\\'); },
        tokenizer(src) {
          if (src.startsWith('/->\\')) return { type: 'arrow-icon', raw: '/->\\' };
        },
        renderer() { return '➡️'; }
      }, {
        name: 'arrow-left-icon',
        level: 'inline',
        start(src) { return src.indexOf('/<-\\'); },
        tokenizer(src) {
          if (src.startsWith('/<-\\')) return { type: 'arrow-left-icon', raw: '/<-\\' };
        },
        renderer() { return '⬅️'; }
      }],
      renderer: {
        // Escape raw HTML blocks/inline so they display as text, not rendered HTML
        html(token) {
          const raw = typeof token === 'string' ? token : (token.raw || token.text || '');
          return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        },
        // Open all links in new tab
        link(token) {
          const href = typeof token === 'string' ? token : (token.href || '');
          const title = (typeof token === 'object' && token.title) ? ` title="${token.title}"` : '';
          const text = (typeof token === 'object' && token.text) ? token.text : href;
          return `<a href="${href}"${title} target="_blank" rel="noopener noreferrer">${text}</a>`;
        }
      }
    });
  }

  // Pre-process markdown
  function preprocessMarkdown(text) {
    // Convert standalone *** lines to a placeholder paragraph (before marked sees it as <hr>)
    // We use a recognizable placeholder that survives markdown rendering
    let result = text.replace(/^\*{3}$/gm, 'NEOWRITER_DINKUS');
    // convert lines starting with "- " to em-dash dialogue
    // (prevents marked from interpreting them as unordered list items)
    // Exception: task items "- [ ]", "- [x]", "- [X]" are left intact for checkbox rendering
    result = result.replace(/^- (?!\[[ xX]\])/gm, '\u2014 ');
    return result;
  }

  // Render markdown text into the preview pane (no scrolling — scroll is handled separately)
  function renderMarkdownToPreview(text) {
    const processed = preprocessMarkdown(text || '');
    const html = (typeof marked !== 'undefined' && typeof marked.parse === 'function') ? marked.parse(processed) : (processed);
    const container = document.createElement('div');
    container.innerHTML = html;
    replaceElementsInContainer(container);

    // Replace NEOWRITER_DINKUS placeholder text nodes with centered ✦✦✦ paragraphs
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null, false);
    const dinkusNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue.trim() === 'NEOWRITER_DINKUS') dinkusNodes.push(node);
    }
    dinkusNodes.forEach(textNode => {
      const p = document.createElement('p');
      p.style.textAlign = 'center';
      p.style.letterSpacing = '1em';
      p.style.margin = '1em 0';
      p.textContent = '\u2726\u2726\u2726';
      const parent = textNode.parentElement;
      // If wrapped in a <p>, replace the whole <p>; otherwise replace just the text node
      if (parent && parent.tagName === 'P') {
        parent.replaceWith(p);
      } else {
        textNode.replaceWith(p);
      }
    });

    preview.innerHTML = container.innerHTML;

    try { renderMermaidDiagrams(preview); } catch (e) { console.error('renderMermaidDiagrams error', e); }
  }

  // --- Cursor-based scroll synchronization ---
  // Uses marked.lexer() tokens to map cursor line to the corresponding rendered DOM element

  function scrollPreviewToCursorPosition() {
    if (!editMode || editMode === 'todo') return;
    if (typeof marked === 'undefined' || typeof marked.lexer !== 'function') return;

    const fullText = (editMode === 'tile') ? getFullStoryText() : getEditorText();
    if (!fullText) return;

    // Compute cursor's character offset in the full text
    let cursorOffset;
    if (editMode === 'tile') {
      if (!currentTileFilename || !tilesOrder.length) return;
      let offsetBefore = 0;
      for (const f of tilesOrder) {
        if (f === currentTileFilename) break;
        offsetBefore += (tilesCache[f] || '').length + 2; // +2 for \n\n join
      }
      cursorOffset = offsetBefore + getEditorCursorOffset();
    } else {
      cursorOffset = getEditorCursorOffset();
    }
    cursorOffset = Math.min(cursorOffset, fullText.length);

    const processed = preprocessMarkdown(fullText);
    let tokens;
    try {
      tokens = marked.lexer(processed);
    } catch (e) {
      return;
    }
    if (!tokens || tokens.length === 0) return;

    // Map cursor offset from original text to processed text position
    // preprocessMarkdown replaces *** (3 chars) with NEOWRITER_DINKUS (16 chars) on standalone lines
    // and - (2 chars) with \u2014  (2 chars) — same length
    // Count *** occurrences before cursor to adjust offset
    let processedCursorOffset = cursorOffset;
    const dinkusRegex = /^\*{3}$/gm;
    let dMatch;
    const textBeforeCursor = fullText.substring(0, cursorOffset);
    let dinkusCount = 0;
    while ((dMatch = dinkusRegex.exec(textBeforeCursor)) !== null) {
      dinkusCount++;
    }
    processedCursorOffset += dinkusCount * (16 - 3); // each *** → NEOWRITER_DINKUS adds 13 chars

    // Find which token contains the cursor offset using character positions
    let accumulated = 0;
    let targetTokenIndex = tokens.length - 1;
    let intraTokenFraction = 1;

    for (let i = 0; i < tokens.length; i++) {
      const tokenLen = (tokens[i].raw || '').length;
      if (accumulated + tokenLen > processedCursorOffset) {
        targetTokenIndex = i;
        intraTokenFraction = tokenLen > 0 ? (processedCursorOffset - accumulated) / tokenLen : 0;
        break;
      }
      accumulated += tokenLen;
    }

    // Map token index to DOM element index (skip 'space' tokens that don't produce elements)
    let domIndex = 0;
    let totalNonSpaceTokens = 0;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== 'space') {
        if (i < targetTokenIndex) domIndex++;
        totalNonSpaceTokens++;
      }
    }
    // If the target token itself is a space, use the next rendered element
    if (tokens[targetTokenIndex] && tokens[targetTokenIndex].type === 'space') {
      intraTokenFraction = 0;
    }

    // Get the corresponding DOM element from preview's children
    const children = preview.children;
    if (!children || children.length === 0) return;

    // Use proportional mapping when token count doesn't match DOM children count
    // (some tokens like inline 'html' don't produce separate block elements)
    let actualIndex;
    if (totalNonSpaceTokens === children.length) {
      // Perfect 1:1 mapping
      actualIndex = Math.min(domIndex, children.length - 1);
    } else {
      // Proportional mapping: scale domIndex to fit actual children count
      actualIndex = Math.round((domIndex / Math.max(1, totalNonSpaceTokens)) * children.length);
      actualIndex = Math.max(0, Math.min(actualIndex, children.length - 1));
    }

    const targetEl = children[actualIndex];
    if (!targetEl) return;

    // Calculate scroll position to center the element (with intra-token offset)
    const elTop = targetEl.offsetTop;
    const elHeight = targetEl.offsetHeight;
    const paneHeight = preview.clientHeight;

    // Target: put the cursor's approximate position within the element at the center of the pane
    const targetY = elTop + (elHeight * intraTokenFraction) - (paneHeight / 2);
    const maxScroll = preview.scrollHeight - paneHeight;

    // Debug logging (uncomment to diagnose scroll sync issues)
    // console.log('[scroll-sync]', {
    //   cursorOffset, processedCursorOffset, fullTextLen: fullText.length,
    //   tokenCount: tokens.length, targetTokenIndex,
    //   targetTokenType: tokens[targetTokenIndex] ? tokens[targetTokenIndex].type : '?',
    //   targetTokenRawStart: tokens[targetTokenIndex] ? (tokens[targetTokenIndex].raw || '').substring(0, 40) : '',
    //   intraTokenFraction: intraTokenFraction.toFixed(3),
    //   domIndex, totalNonSpaceTokens, actualIndex, childrenCount: children.length,
    //   targetElTag: targetEl.tagName, targetElText: targetEl.textContent.substring(0, 30),
    //   elTop, elHeight, paneHeight, scrollHeight: preview.scrollHeight, maxScroll,
    //   targetY: targetY.toFixed(0), finalScrollTop: Math.max(0, Math.min(maxScroll, targetY)).toFixed(0)
    // });

    preview.scrollTop = Math.max(0, Math.min(maxScroll, targetY));
  }

  // --- Full-story rendering (tiles mode) ---

  function getFullStoryText() {
    return tilesOrder.map(f => tilesCache[f] || '').join('\n\n');
  }

  function renderFullStory() {
    const fullText = getFullStoryText();
    renderMarkdownToPreview(fullText);
  }

  // --- Single-highlight rendering (highlight mode) ---

  function renderCurrentHighlight() {
    const text = getEditorText();
    renderMarkdownToPreview(text);
  }

  // --- Keyword pill rendering ---

  function hashStringToInt(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = ((h << 5) - h) + str.charCodeAt(i);
      h |= 0;
    }
    return Math.abs(h);
  }

  function keywordStyleFor(keyword) {
    const palette = [
      // Blue
      { background: 'rgb(219, 234, 254)', color: 'rgb(29,  78, 216)', fontWeight: 'normal', fontStyle: 'normal' },
      { background: 'rgb(219, 234, 254)', color: 'rgb(29,  78, 216)', fontWeight: 'bold',   fontStyle: 'normal' },
      { background: 'rgb(219, 234, 254)', color: 'rgb(67,  56, 202)', fontWeight: 'normal', fontStyle: 'italic' },
      { background: 'rgb(219, 234, 254)', color: 'rgb(67,  56, 202)', fontWeight: 'bold',   fontStyle: 'italic' },
      // Red
      { background: 'rgb(254, 226, 226)', color: 'rgb(185, 28,  28)', fontWeight: 'normal', fontStyle: 'normal' },
      { background: 'rgb(254, 226, 226)', color: 'rgb(185, 28,  28)', fontWeight: 'bold',   fontStyle: 'normal' },
      { background: 'rgb(254, 226, 226)', color: 'rgb(159, 18,  57)', fontWeight: 'normal', fontStyle: 'italic' },
      { background: 'rgb(254, 226, 226)', color: 'rgb(159, 18,  57)', fontWeight: 'bold',   fontStyle: 'italic' },
      // Yellow
      { background: 'rgb(254, 249, 195)', color: 'rgb(161, 98,   7)', fontWeight: 'normal', fontStyle: 'normal' },
      { background: 'rgb(254, 249, 195)', color: 'rgb(161, 98,   7)', fontWeight: 'bold',   fontStyle: 'normal' },
      { background: 'rgb(254, 249, 195)', color: 'rgb(133, 77,  14)', fontWeight: 'normal', fontStyle: 'italic' },
      { background: 'rgb(254, 249, 195)', color: 'rgb(133, 77,  14)', fontWeight: 'bold',   fontStyle: 'italic' },
      // Green
      { background: 'rgb(209, 250, 229)', color: 'rgb(21, 128,  61)', fontWeight: 'normal', fontStyle: 'normal' },
      { background: 'rgb(209, 250, 229)', color: 'rgb(21, 128,  61)', fontWeight: 'bold',   fontStyle: 'normal' },
      { background: 'rgb(209, 250, 229)', color: 'rgb(6,   95,  70)', fontWeight: 'normal', fontStyle: 'italic' },
      { background: 'rgb(209, 250, 229)', color: 'rgb(6,   95,  70)', fontWeight: 'bold',   fontStyle: 'italic' },
      // Purple
      { background: 'rgb(237, 233, 254)', color: 'rgb(109, 40, 217)', fontWeight: 'normal', fontStyle: 'normal' },
      { background: 'rgb(237, 233, 254)', color: 'rgb(109, 40, 217)', fontWeight: 'bold',   fontStyle: 'normal' },
      { background: 'rgb(237, 233, 254)', color: 'rgb(76,  29, 149)', fontWeight: 'normal', fontStyle: 'italic' },
      { background: 'rgb(237, 233, 254)', color: 'rgb(76,  29, 149)', fontWeight: 'bold',   fontStyle: 'italic' },
      // Orange
      { background: 'rgb(255, 237, 213)', color: 'rgb(194, 65,  12)', fontWeight: 'normal', fontStyle: 'normal' },
      { background: 'rgb(255, 237, 213)', color: 'rgb(194, 65,  12)', fontWeight: 'bold',   fontStyle: 'normal' },
      { background: 'rgb(255, 237, 213)', color: 'rgb(217, 119,  6)', fontWeight: 'normal', fontStyle: 'italic' },
      { background: 'rgb(255, 237, 213)', color: 'rgb(217, 119,  6)', fontWeight: 'bold',   fontStyle: 'italic' },
      // Grey
      { background: 'rgb(241, 245, 249)', color: 'rgb(71,  85, 105)', fontWeight: 'normal', fontStyle: 'normal' },
      { background: 'rgb(241, 245, 249)', color: 'rgb(71,  85, 105)', fontWeight: 'bold',   fontStyle: 'normal' },
      { background: 'rgb(241, 245, 249)', color: 'rgb(55,  65,  81)', fontWeight: 'normal', fontStyle: 'italic' },
      { background: 'rgb(241, 245, 249)', color: 'rgb(55,  65,  81)', fontWeight: 'bold',   fontStyle: 'italic' },
    ];
    const key = (typeof keyword === 'string') ? keyword.toLowerCase() : String(keyword || '');
    const idx = hashStringToInt(key) % palette.length;
    return palette[idx];
  }

  function resolveKeywordLabel(kw) {
    if (window.EMOJI_MAP && kw.length > 2 && kw[0] === ':' && kw[kw.length - 1] === ':') {
      return window.EMOJI_MAP[kw.slice(1, -1)] || kw;
    }
    return kw;
  }

  function renderKeywordsInPreview() {
    // Match ‡ followed by word characters or :emoji-shortcode:
    const re = /\u2021([\p{L}\p{N}_-]+|:[a-z0-9_+\-]+:)/gu;

    const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT, null, false);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      textNodes.push(node);
    }

    textNodes.forEach(textNode => {
      if (!textNode.parentElement) return;
      const parent = textNode.parentElement;
      if (parent.closest('code, pre, .mermaid, .keyword-pill')) return;

      const text = textNode.nodeValue;
      if (!re.test(text)) return;
      re.lastIndex = 0;

      const frag = document.createDocumentFragment();
      let lastIndex = 0;
      let match;
      re.lastIndex = 0;
      while ((match = re.exec(text)) !== null) {
        if (match.index > lastIndex) {
          frag.appendChild(document.createTextNode(text.substring(lastIndex, match.index)));
        }
        const span = document.createElement('span');
        span.className = 'keyword-pill';
        span.textContent = resolveKeywordLabel(match[1]); // keyword without the ‡
        const style = keywordStyleFor(match[1]);
        span.style.background = style.background;
        span.style.color = style.color;
        span.style.fontWeight = style.fontWeight;
        span.style.fontStyle = style.fontStyle;
        frag.appendChild(span);
        lastIndex = re.lastIndex;
      }
      if (lastIndex < text.length) {
        frag.appendChild(document.createTextNode(text.substring(lastIndex)));
      }
      parent.replaceChild(frag, textNode);
    });
  }

  // --- Highlight words in preview ---

  // Build a map from normalised highlight name to filename for quick lookup
  function getHighlightNameToFilenameMap() {
    const map = {};
    highlightsList.forEach(hl => {
      if (hl.name) map[normalizeSearch(hl.name)] = hl.filename;
    });
    return map;
  }

  function highlightWordsInPreview() {
    if (!highlightsList || highlightsList.length === 0) return;
    // Sort highlight names by length descending to match longer names first
    const names = highlightsList.map(hl => hl.name).filter(n => n && n.trim());
    names.sort((a, b) => b.length - a.length);
    if (names.length === 0) return;

    const nameToFilename = getHighlightNameToFilenameMap();

    // Build regex from normalised names so accent-insensitive matching works
    const normNames = names.map(n => normalizeSearch(n));
    const escaped = normNames.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const combinedRegex = new RegExp(`\\b(${escaped.join('|')})\\b`, 'g');

    // Walk text nodes in the preview, skip code/pre/mark elements
    const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT, null, false);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      textNodes.push(node);
    }

    textNodes.forEach(textNode => {
      if (!textNode.parentElement) return;
      const parent = textNode.parentElement;
      if (parent.closest('code, pre, mark, .mermaid')) return;

      const text = textNode.nodeValue;
      const [normText, normMap] = buildNormMap(text);
      if (!combinedRegex.test(normText)) return;
      combinedRegex.lastIndex = 0;

      // Split text by matches and create fragment
      const frag = document.createDocumentFragment();
      let origPos = 0;
      let match;
      combinedRegex.lastIndex = 0;
      while ((match = combinedRegex.exec(normText)) !== null) {
        const nStart = match.index;
        const nEnd = nStart + match[0].length;
        const origStart = normMap[nStart];
        const origEnd = nEnd < normMap.length ? normMap[nEnd] : text.length;
        if (origStart > origPos) {
          frag.appendChild(document.createTextNode(text.substring(origPos, origStart)));
        }
        const mark = document.createElement('mark');
        mark.className = 'highlight-mark';
        mark.textContent = text.slice(origStart, origEnd);
        const filename = nameToFilename[match[0]];
        if (filename) {
          mark.dataset.highlightFilename = filename;
          const firstKw = getFirstKeywordForHighlight(filename);
          if (firstKw) {
            const kwStyle = keywordStyleFor(firstKw);
            mark.style.background = kwStyle.background;
            mark.style.color = kwStyle.color;
            mark.style.fontWeight = kwStyle.fontWeight;
            mark.style.fontStyle = kwStyle.fontStyle;
          }
        }
        frag.appendChild(mark);
        origPos = origEnd;
      }
      if (origPos < text.length) {
        frag.appendChild(document.createTextNode(text.substring(origPos)));
      }
      parent.replaceChild(frag, textNode);
    });
  }

  // --- Extract keywords from highlight content ---

  function extractKeywordsFromContent(content) {
    if (!content) return [];
    const re = /\u2021([\p{L}\p{N}_-]+|:[a-z0-9_+\-]+:)/gu;
    const set = new Set();
    let m;
    while ((m = re.exec(content)) !== null) {
      set.add(m[1]);
    }
    return Array.from(set);
  }

  function buildTileTagsCache() {
    tileTagsCache = {};
    for (const [filename, content] of Object.entries(tilesCache)) {
      tileTagsCache[filename] = extractKeywordsFromContent(content);
    }
  }

  function updateTileItemTags(filename) {
    if (!binderTilesList) return;
    const li = binderTilesList.querySelector(`[data-filename="${CSS.escape(filename)}"]`);
    if (!li) return;
    let kws = li.querySelector('.tile-keywords');
    const tags = tileTagsCache[filename] || [];
    if (tags.length === 0) { if (kws) kws.remove(); return; }
    if (!kws) {
      kws = document.createElement('span');
      kws.className = 'tile-keywords highlight-keywords';
      const controls = li.querySelector('.tile-controls');
      li.insertBefore(kws, controls);
    }
    kws.innerHTML = '';
    for (const kw of tags) {
      const pill = document.createElement('span');
      pill.className = 'keyword-pill';
      pill.textContent = resolveKeywordLabel(kw);
      const style = keywordStyleFor(kw);
      pill.style.background = style.background;
      pill.style.color = style.color;
      pill.style.fontWeight = style.fontWeight;
      pill.style.fontStyle = style.fontStyle;
      kws.appendChild(pill);
    }
  }

  // Get the first keyword for a highlight (by filename), or null
  function getFirstKeywordForHighlight(filename) {
    const content = highlightsContentCache[filename];
    if (!content) return null;
    const keywords = extractKeywordsFromContent(content);
    return keywords.length > 0 ? keywords[0] : null;
  }

  // Pre-fetch all highlight contents (for keyword extraction and tooltips)
  async function prefetchAllHighlightContents() {
    if (!currentStoryId || highlightsList.length === 0) return;
    await Promise.all(highlightsList.map(async (hl) => {
      if (highlightsContentCache[hl.filename] !== undefined) return;
      try {
        const res = await api(`/api/story/${currentStoryId}/highlights/${hl.filename}`);
        highlightsContentCache[hl.filename] = res.content || '';
      } catch (e) {
        highlightsContentCache[hl.filename] = '';
      }
    }));
  }

  // --- Highlight hover tooltip ---

  const highlightTooltip = $('highlight-tooltip');
  const highlightTooltipText = $('highlight-tooltip-text');
  const highlightTooltipImg = $('highlight-tooltip-img');
  const highlightsContentCache = {};

  function extractHighlightPreview(content) {
    // Extract first ~3 lines of plain text (strip markdown syntax)
    const lines = (content || '').split('\n').filter(l => l.trim());
    let textLines = [];
    let firstImage = null;

    for (const line of lines) {
      // Check for image
      const imgMatch = line.match(/!\[([^\]]*)\]\(([^)]+)\)/);
      if (imgMatch && !firstImage) {
        firstImage = imgMatch[2];
        continue; // don't include image markdown in text preview
      }
      if (textLines.length < 3) {
        // Strip basic markdown formatting
        let clean = line
          .replace(/^#{1,6}\s+/, '') // headings
          .replace(/\*\*([^*]+)\*\*/g, '$1') // bold
          .replace(/\*([^*]+)\*/g, '$1') // italic
          .replace(/__([^_]+)__/g, '$1') // bold
          .replace(/_([^_]+)_/g, '$1') // italic
          .replace(/~~([^~]+)~~/g, '$1') // strikethrough
          .replace(/`([^`]+)`/g, '$1') // inline code
          .replace(/\+\+([^+]+)\+\+/g, '$1') // underline
          .replace(/\/!\\/g, '⚠️')            // warn icon
          .replace(/\/->\\/g, '➡️')           // arrow icon
          .replace(/\/<-\\/g, '⬅️')           // arrow left icon
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // links
          .replace(/^[-*+]\s+/, '') // list items
          .replace(/^\d+\.\s+/, ''); // numbered list
        if (clean.trim()) textLines.push(clean.trim());
      }
      if (textLines.length >= 3 && firstImage) break;
    }

    // Also scan remaining lines for first image if not found yet
    if (!firstImage) {
      for (const line of lines) {
        const imgMatch = line.match(/!\[([^\]]*)\]\(([^)]+)\)/);
        if (imgMatch) {
          firstImage = imgMatch[2];
          break;
        }
      }
    }

    return {
      text: textLines.join('\n') || '(empty)',
      image: firstImage
    };
  }

  async function fetchHighlightContent(filename) {
    if (highlightsContentCache[filename] !== undefined) {
      return highlightsContentCache[filename];
    }
    if (!currentStoryId) return '';
    try {
      const res = await api(`/api/story/${currentStoryId}/highlights/${filename}`);
      const content = res.content || '';
      highlightsContentCache[filename] = content;
      return content;
    } catch (e) {
      highlightsContentCache[filename] = '';
      return '';
    }
  }

  function showHighlightTooltip(mark, x, y) {
    const filename = mark.dataset.highlightFilename;
    if (!filename) return;

    // Position tooltip near the cursor
    const tooltipX = Math.min(x + 12, window.innerWidth - 320);
    const tooltipY = Math.min(y + 16, window.innerHeight - 200);
    highlightTooltip.style.left = tooltipX + 'px';
    highlightTooltip.style.top = tooltipY + 'px';

    // Show loading state
    highlightTooltipText.textContent = '...';
    highlightTooltipImg.style.display = 'none';
    highlightTooltip.style.display = '';

    // Fetch and display content
    fetchHighlightContent(filename).then(content => {
      // Check if tooltip is still visible (user might have moved away)
      if (highlightTooltip.style.display === 'none') return;

      const { text, image } = extractHighlightPreview(content);
      highlightTooltipText.textContent = text;

      if (image) {
        highlightTooltipImg.src = image;
        highlightTooltipImg.style.display = '';
      } else {
        highlightTooltipImg.style.display = 'none';
      }
    });
  }

  function hideHighlightTooltip() {
    highlightTooltip.style.display = 'none';
    highlightTooltipImg.src = '';
  }

  // Event delegation for highlight mark hover
  preview.addEventListener('mouseenter', (ev) => {
    const mark = ev.target.closest('.highlight-mark');
    if (!mark || !mark.dataset.highlightFilename) return;
    const rect = mark.getBoundingClientRect();
    showHighlightTooltip(mark, rect.left, rect.bottom);
  }, true);

  preview.addEventListener('mouseleave', (ev) => {
    const mark = ev.target.closest('.highlight-mark');
    if (!mark) return;
    // Check if we're leaving the mark element
    const related = ev.relatedTarget;
    if (related && mark.contains(related)) return;
    hideHighlightTooltip();
  }, true);

  // Also hide tooltip on scroll
  preview.addEventListener('scroll', hideHighlightTooltip);

  // --- Preview double-click: navigate editor to clicked position ---
  preview.addEventListener('dblclick', (ev) => {
    if (!editMode || editMode === 'todo') return;
    if (typeof marked === 'undefined' || typeof marked.lexer !== 'function') return;

    // Find the closest top-level child of preview that was clicked
    let targetEl = ev.target;
    while (targetEl && targetEl.parentElement !== preview) {
      targetEl = targetEl.parentElement;
    }
    if (!targetEl || targetEl.parentElement !== preview) return;

    // Find the index of this element among preview's children
    const children = Array.from(preview.children);
    const clickedIndex = children.indexOf(targetEl);
    if (clickedIndex < 0) return;

    const fullText = (editMode === 'tile') ? getFullStoryText() : getEditorText();
    if (!fullText) return;

    const processed = preprocessMarkdown(fullText);
    let tokens;
    try {
      tokens = marked.lexer(processed);
    } catch (e) {
      return;
    }
    if (!tokens || tokens.length === 0) return;

    // Count non-space tokens (same logic as scrollPreviewToCursorPosition)
    let totalNonSpaceTokens = 0;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== 'space') totalNonSpaceTokens++;
    }

    // Reverse-map: clicked DOM index → token index
    let targetTokenIndex;
    if (totalNonSpaceTokens === children.length) {
      // Perfect 1:1 mapping — find the Nth non-space token
      let count = 0;
      targetTokenIndex = 0;
      for (let i = 0; i < tokens.length; i++) {
        if (tokens[i].type !== 'space') {
          if (count === clickedIndex) { targetTokenIndex = i; break; }
          count++;
        }
      }
    } else {
      // Proportional mapping (reverse of the forward mapping)
      const proportionalTokenPos = (clickedIndex / Math.max(1, children.length)) * totalNonSpaceTokens;
      let count = 0;
      targetTokenIndex = 0;
      for (let i = 0; i < tokens.length; i++) {
        if (tokens[i].type !== 'space') {
          if (count >= Math.round(proportionalTokenPos)) { targetTokenIndex = i; break; }
          count++;
        }
        if (i === tokens.length - 1) targetTokenIndex = i;
      }
    }

    // Compute character offset at the start of this token in the processed text
    let processedOffset = 0;
    for (let i = 0; i < targetTokenIndex; i++) {
      processedOffset += (tokens[i].raw || '').length;
    }

    // Map processed offset back to original text offset
    // (reverse the dinkus adjustment: each NEOWRITER_DINKUS in processed = *** in original)
    let originalOffset = processedOffset;
    const dinkusRegex = /NEOWRITER_DINKUS/g;
    const processedBeforeOffset = processed.substring(0, processedOffset);
    let dinkusCount = 0;
    let dm;
    while ((dm = dinkusRegex.exec(processedBeforeOffset)) !== null) {
      dinkusCount++;
    }
    originalOffset -= dinkusCount * (16 - 3); // reverse: subtract the 13 chars added per dinkus

    originalOffset = Math.max(0, Math.min(originalOffset, fullText.length));

    if (editMode === 'tile') {
      // Determine which tile contains this offset
      let accumulated = 0;
      let targetTileFilename = tilesOrder[0];
      let offsetInTile = originalOffset;

      for (const f of tilesOrder) {
        const tileLen = (tilesCache[f] || '').length;
        if (accumulated + tileLen >= originalOffset) {
          targetTileFilename = f;
          offsetInTile = originalOffset - accumulated;
          break;
        }
        accumulated += tileLen + 2; // +2 for \n\n join
      }

      // Compute line number within the tile
      const tileContent = tilesCache[targetTileFilename] || '';
      let lineIndex = 0;
      for (let i = 0; i < offsetInTile && i < tileContent.length; i++) {
        if (tileContent[i] === '\n') lineIndex++;
      }

      // Open the tile at that line
      openTile(targetTileFilename, lineIndex);
    } else if (editMode === 'highlight') {
      // Position cursor in the current highlight
      const content = getEditorText();
      let lineIndex = 0;
      for (let i = 0; i < originalOffset && i < content.length; i++) {
        if (content[i] === '\n') lineIndex++;
      }
      const lines = content.split('\n');
      let charPos = 0;
      for (let i = 0; i < lineIndex && i < lines.length; i++) {
        charPos += lines[i].length + 1;
      }
      setCursorAtOffset(charPos);
      editor.focus();
    }
  });

  // --- Render dispatcher ---

  function renderPreview() {
    if (editMode === 'todo') return; // todo view manages its own rendering
    if (editMode === 'tile') {
      renderFullStory();
    } else if (editMode === 'highlight') {
      renderCurrentHighlight();
    } else {
      // No active edit — show full story if we have tiles
      if (tilesOrder.length > 0) {
        renderMarkdownToPreview(getFullStoryText());
      } else {
        preview.innerHTML = '';
      }
    }
    // Apply keyword pill rendering and highlight word marking after rendering
    renderKeywordsInPreview();
    if (highlightsRenderEnabled) {
      highlightWordsInPreview();
    }
    applyFilterHighlightInPreview();
  }

  // Fetch all tile contents for the current story
  async function fetchAllTilesContent() {
    if (!currentStoryId) return;
    try {
      const tiles = await api(`/api/story/${currentStoryId}/tiles`);
      const tilesList = Array.isArray(tiles) ? tiles : [];
      tilesOrder = tilesList.map(t => t.filename);
      tilesCache = {};
      tileTagsCache = {};
      tileNamesCache = {};
      tilesList.forEach(t => { tileNamesCache[t.filename] = t.name; });
      await Promise.all(tilesList.map(async (tile) => {
        try {
          const res = await api(`/api/story/${currentStoryId}/tiles/${tile.filename}`);
          tilesCache[tile.filename] = res.content || '';
        } catch (e) {
          tilesCache[tile.filename] = '';
        }
      }));
    } catch (e) {
      console.error('failed to fetch all tiles content', e);
    }
  }

  // Fetch highlights list
  async function fetchHighlightsList() {
    if (!currentStoryId) return;
    try {
      const hl = await api(`/api/story/${currentStoryId}/highlights`);
      highlightsList = Array.isArray(hl) ? hl : [];
      highlightNamesCache = {};
      highlightsList.forEach(h => { highlightNamesCache[h.filename] = h.name; });
    } catch (e) {
      console.error('failed to fetch highlights', e);
      highlightsList = [];
    }
  }

  // --- View switching ---

  // --- Publish toggle helpers ---

  function updatePublishButton() {
    if (!togglePublishEl) return;
    if (storyPublished) {
      togglePublishEl.textContent = 'Published \u2713';
      togglePublishEl.style.background = '#e8f5e9';
      togglePublishEl.style.color = '#2e7d32';
    } else {
      togglePublishEl.textContent = 'Published \u2717';
      togglePublishEl.style.background = '#f5f5f5';
      togglePublishEl.style.color = '#888';
    }
  }

  async function fetchPublishState() {
    if (!currentStoryId) return;
    try {
      const res = await api(`/api/story/${currentStoryId}/published`);
      storyPublished = !!res.published;
    } catch (e) {
      storyPublished = false;
    }
    updatePublishButton();
  }

  async function togglePublish() {
    if (!currentStoryId) return;
    const newState = !storyPublished;
    try {
      await api(`/api/story/${currentStoryId}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ published: newState })
      });
      storyPublished = newState;
      updatePublishButton();
    } catch (e) {
      console.error('toggle publish failed', e);
      alert('Failed to update publish state');
    }
  }

  if (togglePublishEl) {
    togglePublishEl.addEventListener('click', togglePublish);
  }
  if (btnExportStory && exportDropdown) {
    btnExportStory.addEventListener('click', (e) => {
      e.stopPropagation();
      exportDropdown.style.display = exportDropdown.style.display === 'none' ? 'block' : 'none';
    });
    document.addEventListener('click', () => { exportDropdown.style.display = 'none'; });
  }
  if (exportOptZip) {
    exportOptZip.addEventListener('click', () => {
      if (currentStoryId) window.location.href = `/api/story/${currentStoryId}/export`;
      exportDropdown.style.display = 'none';
    });
  }
  if (exportOptPdf) {
    exportOptPdf.addEventListener('click', async () => {
      exportDropdown.style.display = 'none';
      const preview = document.getElementById('preview');
      if (!preview) return;
      const filename = (currentStoryName || 'story').replace(/[^a-z0-9_\-]/gi, '_') + '.pdf';

      const renderPane = document.getElementById('render-pane');
      const editorPane = document.getElementById('editor-pane');
      const menuEl     = document.getElementById('menu');
      const handles    = document.querySelectorAll('.resize-handle');

      const savedRenderW   = renderPane ? renderPane.style.width    : null;
      const savedRenderMW  = renderPane ? renderPane.style.maxWidth : null;
      const savedEditor    = editorPane ? editorPane.style.display  : null;
      const savedMenu      = menuEl     ? menuEl.style.display     : null;
      const savedOverflow  = preview.style.overflow;
      const savedHeight    = preview.style.height;
      const savedPreviewW  = preview.style.width;
      const savedPreviewBg = preview.style.backgroundColor;

      // Hide panels so the render-pane expands to fill the available viewport width,
      // giving wide tables (e.g. 6-column emoji reference) the most room before
      // html2pdf.js scales the render down to fit A4 (canvas.width = 719px at scale:1).
      if (editorPane) editorPane.style.display = 'none';
      if (menuEl)     menuEl.style.display     = 'none';
      handles.forEach(h => { h.style.display = 'none'; });
      if (renderPane) { renderPane.style.width = ''; renderPane.style.maxWidth = ''; }
      preview.style.overflow = 'visible';
      preview.style.height   = 'auto';

      // Inject a temporary style to reduce table font size as a safeguard for
      // any tables still wider than the content area after the width increase.
      const pdfTableStyle = document.createElement('style');
      pdfTableStyle.id = '__pdf-table-style__';
      pdfTableStyle.textContent = '#preview table { font-size: 11px !important; }';
      document.head.appendChild(pdfTableStyle);

      // Two rAF ticks so the flex layout, table styles, and SVGs reflow before capture
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

      // Stamp mermaid SVG pixel dimensions so html2canvas serialises them at
      // their rendered size rather than the raw viewBox dimensions.
      const mermaidSvgs = Array.from(preview.querySelectorAll('.mermaid svg'));
      const savedSvgDims = mermaidSvgs.map(svg => {
        const r = svg.getBoundingClientRect();
        const w = Math.round(r.width);
        const h = Math.round(r.height);
        const prev = { w: svg.getAttribute('width'), h: svg.getAttribute('height') };
        svg.setAttribute('width',  w);
        svg.setAttribute('height', h);
        return prev;
      });

      // Record HR cut positions: collect next-sibling refs first, then hide ALL
      // HRs at once and reflow. The cut positions themselves are computed AFTER the
      // canvas is rendered, so the layout matches the canvas (both at the same width).
      const A4_INNER_RATIO = 277 / 190; // (297-20)mm / (210-20)mm
      const hrEls = Array.from(preview.querySelectorAll('hr'));
      const hrNextEls = hrEls.map(hr => {
        let next = hr.nextElementSibling;
        if (!next && hr.parentElement !== preview) next = hr.parentElement.nextElementSibling;
        return next;
      }).filter(Boolean);
      hrEls.forEach(hr => { hr.style.display = 'none'; });
      await new Promise(r => requestAnimationFrame(r));

      const isDark  = document.body.classList.contains('dark');
      const pageBg  = isDark ? '#232325' : '#ffffff'; // render-pane bg in dark, white in light

      // Set preview background explicitly so html2canvas captures the correct colour.
      // Without this, the preview is transparent and html2canvas may fall back to white.
      preview.style.backgroundColor = pageBg;

      const pdfOpts = {
        margin: 10,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 1, useCORS: true, backgroundColor: pageBg },
        pagebreak: { mode: [] },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
      };

      try {
        // Render the full document to a single canvas (natural height, no spacers).
        // html2pdf internally constrains the render width to fit A4 (canvas.width ≈ 719px),
        // so we must compute element positions AFTER the canvas is rendered, with the
        // layout constrained to the same width, to avoid a DOM-vs-canvas mismatch.
        const canvas = await html2pdf().set(pdfOpts).from(preview)
          .toCanvas().then(function () { return this.prop.canvas; });

        // After canvas rendering html2pdf has restored the preview to its original width.
        // Set preview.style.width directly (not via the render pane, which doesn't reflow
        // the preview due to overflow:visible) so text reflows at exactly canvas.width,
        // then measure positions — now they exactly match the canvas coordinates.
        preview.style.width = canvas.width + 'px';
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

        const previewRect = preview.getBoundingClientRect();
        const hrCuts = hrNextEls
          .map(el => Math.round(el.getBoundingClientRect().top - previewRect.top))
          .filter(y => y > 0)
          .sort((a, b) => a - b);

        // Collect block element top positions so non-HR page cuts can be snapped
        // to element boundaries, avoiding mid-sentence splits.
        const blockTops = Array.from(preview.querySelectorAll(
          'h1, h2, h3, h4, h5, h6, p, li, dt, dd, table, blockquote, pre, .mermaid'
        )).map(el => Math.round(el.getBoundingClientRect().top - previewRect.top))
          .filter(y => y > 0)
          .sort((a, b) => a - b);

        // Restore preview width now that positions are captured (slicing only uses the canvas).
        preview.style.width = savedPreviewW;
        if (renderPane) renderPane.style.width = savedRenderW || '';

        // Obtain the jsPDF constructor by rendering a throw-away 1px element.
        const dummyEl = document.createElement('div');
        dummyEl.style.cssText = 'width:1px;height:1px;position:fixed;left:-9999px;';
        document.body.appendChild(dummyEl);
        const dummyPdf = await html2pdf().set(pdfOpts).from(dummyEl)
          .toPdf().then(function () { return this.prop.pdf; });
        document.body.removeChild(dummyEl);

        // pxPageH: canvas pixels per A4 inner page (canvas.width × aspect ratio).
        // Each slice is at most pxPageH tall; HR cuts end a page early so the next
        // section starts at the top of the following page.
        const pxPageH   = Math.floor(canvas.width * A4_INNER_RATIO);
        const MARGIN_MM = 10;
        const IW_MM     = 190; // inner width  (210 - 2×10)
        const IH_MM     = 277; // inner height (297 - 2×10)

        const MIN_PAGE_FILL = 0.35; // skip HR/block-snap cuts that fill < 35% of a page

        const slices = [];
        let y = 0, hi = 0;
        while (y < canvas.height) {
          const naturalEnd = y + pxPageH;
          // Advance past stale HR cuts (at or before current page start)
          while (hi < hrCuts.length && hrCuts[hi] <= y) hi++;

          let end;
          // Find the first HR cut within this page window that meets the minimum fill threshold.
          // Skip short HR cuts rather than creating near-blank pages.
          let usedHr = false;
          for (let j = hi; j < hrCuts.length && hrCuts[j] < naturalEnd; j++) {
            if (hrCuts[j] - y >= MIN_PAGE_FILL * pxPageH) {
              end = hrCuts[j];
              hi = j + 1;
              usedHr = true;
              break;
            }
          }

          if (!usedHr) {
            // Block snap: only snap to blocks at least MIN_PAGE_FILL from the page start,
            // so we don't create near-blank pages by snapping to the very first element.
            const nominal = Math.min(naturalEnd, canvas.height);
            const minSnapY = y + Math.floor(MIN_PAGE_FILL * pxPageH);
            let snap = nominal;
            for (let k = blockTops.length - 1; k >= 0; k--) {
              if (blockTops[k] >= minSnapY && blockTops[k] < nominal) { snap = blockTops[k]; break; }
            }
            end = snap;
          }
          if (end > y) slices.push({ start: y, end });
          y = end;
        }

        const pdf = dummyPdf; // reuse html2pdf's own jsPDF instance — plugins (addImage, save) are on the instance, not the prototype
        for (let i = 0; i < slices.length; i++) {
          if (i > 0) pdf.addPage();
          const { start, end } = slices[i];
          const sliceH   = end - start;
          const sliceHMm = (sliceH / pxPageH) * IH_MM;
          const sc  = document.createElement('canvas');
          sc.width  = canvas.width;
          sc.height = sliceH;
          const ctx = sc.getContext('2d');
          // Fill canvas background so JPEG has no transparent → white fallback,
          // and so the page margins / empty space below content match the theme.
          ctx.fillStyle = pageBg;
          ctx.fillRect(0, 0, sc.width, sc.height);
          ctx.drawImage(canvas, 0, start, canvas.width, sliceH, 0, 0, canvas.width, sliceH);
          if (isDark) {
            // Fill PDF page background (margins + any empty space below the image).
            pdf.setFillColor(35, 35, 37); // #232325
            pdf.rect(0, 0, 210, 297, 'F');
          }
          pdf.addImage(sc.toDataURL('image/jpeg', 0.98), 'JPEG', MARGIN_MM, MARGIN_MM, IW_MM, sliceHMm);
        }
        pdf.save(filename);

      } finally {
        // Remove temporary table font-size style
        document.getElementById('__pdf-table-style__')?.remove();
        // Restore SVG dimensions
        mermaidSvgs.forEach((svg, i) => {
          const p = savedSvgDims[i];
          p.w !== null ? svg.setAttribute('width',  p.w) : svg.removeAttribute('width');
          p.h !== null ? svg.setAttribute('height', p.h) : svg.removeAttribute('height');
        });
        // Restore HR visibility
        hrEls.forEach(hr => { hr.style.display = ''; });
        // Restore layout
        if (renderPane) { renderPane.style.width = savedRenderW; renderPane.style.maxWidth = savedRenderMW; }
        if (editorPane) editorPane.style.display = savedEditor;
        if (menuEl)     menuEl.style.display     = savedMenu;
        handles.forEach(h => { h.style.display = ''; });
        preview.style.overflow        = savedOverflow;
        preview.style.height          = savedHeight;
        preview.style.width           = savedPreviewW;
        preview.style.backgroundColor = savedPreviewBg;
      }
    });
  }

  async function importZip(storyId = null) {
    if (!importFileInput) return;
    importFileInput.value = '';
    importFileInput.onchange = async () => {
      const file = importFileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const base64 = reader.result.split(',')[1];
        try {
          const body = { data: base64 };
          if (storyId) body.storyId = storyId;
          const res = await api('/api/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          if (!res?.id) throw new Error(res?.error || 'import failed');
          await loadList();
          showBinder(res.id, res.name);
        } catch (e) {
          alert('Import failed: ' + (e.message || 'unknown error'));
        }
      };
      reader.readAsDataURL(file);
    };
    importFileInput.click();
  }

  if (btnImport) btnImport.addEventListener('click', () => importZip(null));
  if (btnImportBinder) btnImportBinder.addEventListener('click', () => importZip(currentStoryId));

  // --- Word-count target: inline footer editing ---
  async function saveWordGoal(value) {
    const wordTarget = parseInt(value, 10) || 0;
    if (!currentStoryId) return;
    try {
      await api(`/api/story/${currentStoryId}/target`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wordTarget }),
      });
      currentWordTarget = wordTarget;
      // Update cached list so re-entering the story picks up the new value
      const entry = cachedStoryList.find(i => i.id === currentStoryId);
      if (entry) { if (wordTarget) entry.wordTarget = wordTarget; else delete entry.wordTarget; }
      updateWordGoalLabel();
      updateStats(editor ? editor.value : '');
    } catch (e) { console.error('set target failed', e); }
  }

  if (wordGoalLabel) {
    wordGoalLabel.style.cssText = 'font-size:0.75rem; cursor:pointer; white-space:nowrap;';
    wordGoalLabel.addEventListener('click', () => {
      if (!currentStoryId || !wordGoalInput) return;
      wordGoalLabel.style.display = 'none';
      wordGoalInput.value = currentWordTarget || '';
      wordGoalInput.style.display = '';
      wordGoalInput.focus();
      wordGoalInput.select();
    });
  }

  if (wordGoalInput) {
    wordGoalInput.addEventListener('input', () => {
      wordGoalInput.value = wordGoalInput.value.replace(/\D/g, '');
    });
    wordGoalInput.addEventListener('keydown', async (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); wordGoalInput.blur(); }
      if (ev.key === 'Escape') {
        wordGoalInput.style.display = 'none';
        if (wordGoalLabel) wordGoalLabel.style.display = '';
      }
    });
    wordGoalInput.addEventListener('blur', async () => {
      wordGoalInput.style.display = 'none';
      if (wordGoalLabel) wordGoalLabel.style.display = '';
      await saveWordGoal(wordGoalInput.value);
    });
  }

  async function showStoryList({ updateUrl = true } = {}) {
    clearTimeout(saveTimer);
    saveTimer = null;
    await saveCurrent();
    storyListEl.style.display = '';
    document.querySelector('.menu-controls').style.display = '';
    binderEl.style.display = 'none';
    if (globalTodoSection) globalTodoSection.style.display = '';
    globalTodoActive = false;
    if (globalTodoEntry) globalTodoEntry.classList.remove('active');
    currentStoryId = null;
    currentStoryName = null;
    currentWordTarget = 0;
    if (wordGoalArea) wordGoalArea.style.display = 'none';
    editMode = null;
    currentTileFilename = null;
    currentHighlightFilename = null;
    tilesOrder = [];
    tilesCache = {};
    highlightsList = [];
    if (editor) {
      editor.value = '';
      editor.disabled = true;
      editor.placeholder = 'create or open a story';
    }
    if (openStoryEl) openStoryEl.textContent = '';
    if (currentName) currentName.textContent = '';
    updateStats('');
    if (preview) preview.innerHTML = '';
    // Hide publish + export buttons when no story is open
    if (togglePublishEl) togglePublishEl.style.display = 'none';
    if (exportBtnWrap) exportBtnWrap.style.display = 'none';
    storyPublished = false;
    refreshGlobalTodoBadge();
    updateEditorRuler();
    setMobileTab('files');
    if (updateUrl) {
      history.pushState({ type: 'story-list' }, '', '/');
    }
  }

  async function showBinder(storyId, storyName, { targetTile, targetHighlight, updateUrl = true } = {}) {
    currentStoryId = storyId;
    currentStoryName = storyName;
    currentWordTarget = cachedStoryList.find(i => i.id === storyId)?.wordTarget || 0;
    if (wordGoalArea) wordGoalArea.style.display = '';
    updateWordGoalLabel();
    editMode = null;
    currentTileFilename = null;
    currentHighlightFilename = null;
    globalTodoActive = false;
    if (globalTodoEntry) globalTodoEntry.classList.remove('active');
    storyListEl.style.display = 'none';
    document.querySelector('.menu-controls').style.display = 'none';
    if (globalTodoSection) globalTodoSection.style.display = 'none';
    binderEl.style.display = '';
    setMobileTab('files');
    applyHighlight(binderStoryName, storyName, filterQuery);

    // Show publish + export buttons when a story is open
    if (togglePublishEl) {
      togglePublishEl.style.display = 'inline-block';
      await fetchPublishState();
    }
    if (exportBtnWrap) exportBtnWrap.style.display = 'inline-flex';

    await fetchAllTilesContent();
    buildTileTagsCache();
    await fetchHighlightsList();
    await prefetchAllHighlightContents();
    loadTilesList();
    loadHighlightsList();
    refreshTodoBadge();
    const defaultTile = (() => {
      const matchingTiles = getMatchingTiles();
      return matchingTiles !== null
        ? (matchingTiles.length > 0 ? matchingTiles[0] : null)
        : tilesOrder[0];
    })();

    if (targetHighlight) {
      await openHighlight(targetHighlight, undefined, { updateUrl });
    } else if (targetTile || defaultTile) {
      await openTile(targetTile || defaultTile, undefined, { updateUrl });
    } else {
      renderPreview();
    }
  }

  // --- Story list ---

  function buildStoryItem(item) {
    const li = document.createElement('li');
    li.className = 'story-item';
    li.dataset.id = item.id;

    const left = document.createElement('div');
    left.style.display = 'inline-flex';
    left.style.alignItems = 'center';
    left.style.gap = '8px';
    left.style.flex = '1';
    left.style.overflow = 'hidden';

    if (item.published) {
      const dot = document.createElement('span');
      dot.title = 'Published';
      dot.style.cssText = 'display:inline-block;width:7px;height:7px;border-radius:50%;background:#e8f5e9;border:1px solid #2e7d32;flex-shrink:0;';
      left.appendChild(dot);
    }
    const nameSpan = document.createElement('span');
    nameSpan.className = 'story-name';
    applyHighlight(nameSpan, item.name || 'Untitled', filterQuery);
    nameSpan.style.cursor = 'pointer';
    left.appendChild(nameSpan);
    li.appendChild(left);

    const storyTagsContainer = document.createElement('span');
    storyTagsContainer.className = 'story-keywords';
    li.appendChild(storyTagsContainer);

    const controls = document.createElement('div');
    controls.style.display = 'inline-flex';
    controls.style.gap = '6px';
    controls.style.alignItems = 'center';

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'btn-delete';
    deleteBtn.innerHTML = '<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor"><path d="M5.5 5.5A.5.5 0 0 1 6 6v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm2.5 0a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm3 .5a.5.5 0 0 0-1 0v6a.5.5 0 0 0 1 0V6z"/><path fill-rule="evenodd" d="M14.5 3a1 1 0 0 1-1 1H13v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4h-.5a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1H6a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1h3.5a1 1 0 0 1 1 1v1zM4.118 4 4 4.059V13a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4.059L11.882 4H4.118zM2.5 3V2h11v1h-11z"/></svg>';
    deleteBtn.title = 'Delete story';
    controls.appendChild(deleteBtn);

    li.appendChild(controls);

    left.addEventListener('click', () => showBinder(item.id, item.name));
    nameSpan.addEventListener('click', (ev) => { ev.stopPropagation(); showBinder(item.id, item.name); });

    deleteBtn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const ok = confirm(`Delete "${item.name || 'Untitled'}"? This action cannot be undone.`);
      if (!ok) return;
      try {
        const resp = await fetch(`/api/story/${item.id}`, { method: 'DELETE', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        if (!resp.ok) throw new Error('delete failed');
        if (currentStoryId === item.id) showStoryList();
        await loadList();
      } catch (e) {
        console.error('delete failed', e);
        alert('Delete failed');
      }
    });

    return li;
  }

  function applyFilterHighlightInPreview() {
    if (!filterQuery || filterQuery.length < 1) return;
    const escaped = filterQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'gi');

    const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT, null, false);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) textNodes.push(node);

    textNodes.forEach(textNode => {
      if (!textNode.parentElement) return;
      if (textNode.parentElement.closest('code, pre, .mermaid')) return;

      const text = textNode.nodeValue;
      const [normText, normMap] = buildNormMap(text);
      if (!regex.test(normText)) return;
      regex.lastIndex = 0;

      const frag = document.createDocumentFragment();
      let origPos = 0;
      let match;
      while ((match = regex.exec(normText)) !== null) {
        const nStart = match.index;
        const nEnd = nStart + match[0].length;
        const origStart = normMap[nStart];
        const origEnd = nEnd < normMap.length ? normMap[nEnd] : text.length;
        if (origStart > origPos) {
          frag.appendChild(document.createTextNode(text.slice(origPos, origStart)));
        }
        const mark = document.createElement('mark');
        mark.className = 'filter-mark';
        mark.textContent = text.slice(origStart, origEnd);
        frag.appendChild(mark);
        origPos = origEnd;
      }
      if (origPos < text.length) frag.appendChild(document.createTextNode(text.slice(origPos)));
      textNode.parentNode.replaceChild(frag, textNode);
    });
  }

  // --- Editor overview ruler ---

  const editorRuler = document.getElementById('editor-ruler');

  function updateEditorRuler() {
    if (!editorRuler) return;
    editorRuler.querySelectorAll('.ruler-mark').forEach(m => m.remove());
    if (filterQuery) {
      const text = getEditorText();
      if (text) {
        const lines = text.split('\n');
        const total = lines.length;
        const escaped = filterQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(escaped, 'i');
        lines.forEach((line, i) => {
          if (!regex.test(normalizeSearch(line))) return;
          const mark = document.createElement('div');
          mark.className = 'ruler-mark';
          mark.style.top = `${((i + 0.5) / total) * 100}%`;
          mark.dataset.line = i;
          const vp = editorRuler.querySelector('.ruler-viewport');
          editorRuler.insertBefore(mark, vp || null);
        });
      }
    }
    updateRulerViewport();
  }

  function updateRulerViewport() {
    if (!editorRuler) return;
    let vp = editorRuler.querySelector('.ruler-viewport');
    if (!vp) {
      vp = document.createElement('div');
      vp.className = 'ruler-viewport';
      editorRuler.appendChild(vp);
    }
    const sh = editor.scrollHeight;
    const ch = editor.clientHeight;
    if (sh <= ch) { vp.style.display = 'none'; return; }
    vp.style.display = '';
    vp.style.top = `${(editor.scrollTop / sh) * 100}%`;
    vp.style.height = `${(ch / sh) * 100}%`;
  }

  if (editorRuler) {
    editorRuler.addEventListener('click', (ev) => {
      const mark = ev.target.closest('.ruler-mark');
      if (mark && mark.dataset.line !== undefined) {
        const lineIndex = parseInt(mark.dataset.line, 10);
        const text = getEditorText();
        const lines = text.split('\n');
        let charPos = 0;
        for (let i = 0; i < lineIndex && i < lines.length; i++) {
          charPos += lines[i].length + 1;
        }
        editor.focus();
        editor.setSelectionRange(charPos, charPos);
      } else {
        const rect = editorRuler.getBoundingClientRect();
        const fraction = (ev.clientY - rect.top) / rect.height;
        editor.scrollTop = fraction * editor.scrollHeight;
        editor.focus();
      }
    });
  }

  // --- Filter helpers ---

  function normalizeSearch(s) {
    return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  // Returns [normalizedStr, map] where map[i] is the original-string index for position i.
  function buildNormMap(text) {
    const map = [];
    let normStr = '';
    for (let i = 0; i < text.length; i++) {
      const stripped = text[i].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      for (let k = 0; k < stripped.length; k++) {
        map.push(i);
        normStr += stripped[k];
      }
    }
    return [normStr, map];
  }

  // Renders text into el, wrapping the first occurrence of query in <mark>.
  function applyHighlight(el, text, query) {
    el.textContent = '';
    if (!query) { el.textContent = text; return; }
    const [normText, map] = buildNormMap(text);
    const nIdx = normText.indexOf(query);
    if (nIdx === -1) { el.textContent = text; return; }
    const origStart = map[nIdx];
    const origEnd = nIdx + query.length < map.length ? map[nIdx + query.length] : text.length;
    el.appendChild(document.createTextNode(text.slice(0, origStart)));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(origStart, origEnd);
    el.appendChild(mark);
    el.appendChild(document.createTextNode(text.slice(origEnd)));
  }

  // --- Contenteditable editor helpers ---

  function getEditorText() {
    if (!editor) return '';
    return editor.value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  }

  function setEditorContent(text) {
    editor.value = text || '';
  }

  function getEditorCursorOffset() {
    return editor.selectionEnd || 0;
  }

  function setCursorAtOffset(charPos) {
    try { editor.setSelectionRange(charPos, charPos); } catch (e) {}
  }

  // Insert `text` replacing the selection range [start, end] in the editor.
  function editorInsertWithRange(text, range) {
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const full = getEditorText();
    editor.value = full.slice(0, start) + text + full.slice(end);
    setCursorAtOffset(start + text.length);
    editor.dispatchEvent(new Event('input'));
    editor.focus();
  }

  function editorInsertAt(text, startOffset, endOffset) {
    const full = getEditorText();
    const newText = full.slice(0, startOffset) + text + full.slice(endOffset);
    editor.value = newText;
    setCursorAtOffset(startOffset + text.length);
    editor.dispatchEvent(new Event('input'));
    editor.focus();
  }

  function getMatchingTiles() {
    if (!filterQuery || !filterResults) return null; // null = no filter, show all
    const match = filterResults.find(r => r.id === currentStoryId);
    return match ? match.matchingTiles : []; // [] = story not matched, hide all
  }

  function getMatchingHighlights() {
    if (!filterQuery || !filterResults) return null;
    const match = filterResults.find(r => r.id === currentStoryId);
    return match ? match.matchingHighlights : [];
  }

  async function refreshFilterResults() {
    if (!filterQuery) return;
    try {
      const results = await api(`/api/search?q=${encodeURIComponent(filterQuery)}`);
      filterResults = Array.isArray(results) ? results : [];
    } catch (e) {
      console.error('filter refresh failed', e);
    }
  }

  async function applyFilter(q) {
    filterQuery = normalizeSearch(q.trim());
    if (currentStoryId) {
      // In binder view: fetch fresh results then re-render tile/highlight lists
      if (filterQuery) {
        try {
          const results = await api(`/api/search?q=${encodeURIComponent(filterQuery)}`);
          filterResults = Array.isArray(results) ? results : [];
        } catch (e) {
          console.error('filter search failed', e);
          filterResults = [];
        }
      } else {
        filterResults = null;
      }
      loadTilesList();
      loadHighlightsList();
      applyHighlight(binderStoryName, currentStoryName, filterQuery);
      renderPreview();
      updateEditorRuler();
    } else {
      // In story list view: loadList handles the search internally
      await loadList();
    }
  }

  async function loadList() {
    storyListEl.innerHTML = '';
    try {
      const list = await api('/api/list');
      const items = Array.isArray(list) ? list : [];
      cachedStoryList = items;
      items.sort((a, b) => {
        if (!!a.published !== !!b.published) return a.published ? -1 : 1;
        return (a.name || '').localeCompare(b.name || '');
      });
      if (filterQuery) {
        const results = await api(`/api/search?q=${encodeURIComponent(filterQuery)}`);
        filterResults = Array.isArray(results) ? results : [];
        const matchIds = new Set(filterResults.map(r => r.id));
        items.forEach(item => {
          const li = buildStoryItem(item);
          const contentMatch = matchIds.has(item.id);
          const nameMatch = normalizeSearch(item.name || '').includes(filterQuery);
          if (!contentMatch && !nameMatch) li.classList.add('dimmed');
          storyListEl.appendChild(li);
        });
      } else {
        filterResults = null;
        items.forEach(item => {
          storyListEl.appendChild(buildStoryItem(item));
        });
      }
      // Fetch and apply tile keyword pills asynchronously so the list renders first
      api('/api/tags').then(tagMap => {
        if (!tagMap || typeof tagMap !== 'object') return;
        for (const [id, tags] of Object.entries(tagMap)) {
          const li = storyListEl.querySelector(`[data-id="${CSS.escape(id)}"]`);
          if (!li) continue;
          const tagsEl = li.querySelector('.story-keywords');
          if (!tagsEl) continue;
          for (const kw of tags) {
            const pill = document.createElement('span');
            pill.className = 'keyword-pill';
            pill.textContent = resolveKeywordLabel(kw);
            const style = keywordStyleFor(kw);
            pill.style.background = style.background;
            pill.style.color = style.color;
            pill.style.fontWeight = style.fontWeight;
            pill.style.fontStyle = style.fontStyle;
            pill.style.cursor = 'pointer';
            pill.addEventListener('click', ev => {
              ev.stopPropagation();
              const name = li.querySelector('.story-name')?.textContent || '';
              showBinder(id, name);
            });
            tagsEl.appendChild(pill);
          }
        }
      }).catch(() => {});
    } catch (e) {
      console.error('failed to load list', e);
      storyListEl.innerHTML = '<li class="error">Failed to load</li>';
    }
  }

  async function createStory() {
    const name = prompt('Story name', 'Untitled');
    if (!name) return;
    try {
      const res = await api('/api/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      await loadList();
      if (res && res.id) {
        await showBinder(res.id, res.name);
        if (res.tile && res.tile.filename && currentTileFilename !== res.tile.filename) {
          await openTile(res.tile.filename);
        }
      }
    } catch (e) {
      console.error('create failed', e);
      alert('Create failed');
    }
  }

  // --- Binder: tiles list ---

  function loadTilesList() {
    binderTilesList.innerHTML = '';
    if (!currentStoryId) return;
    const matchingTiles = getMatchingTiles(); // null = no filter
    if (tilesOrder.length === 0) {
      const placeholder = document.createElement('li');
      placeholder.className = 'binder-placeholder';
      placeholder.textContent = 'No tiles yet';
      binderTilesList.appendChild(placeholder);
      return;
    }
    tilesOrder.forEach(filename => {
      const tile = { filename, name: tileNamesCache[filename] || filename.replace(/\.md$/, '') };
      const li = buildTileItem(tile);
      if (matchingTiles !== null) {
        const contentMatch = matchingTiles.includes(filename);
        const nameMatch = normalizeSearch(tile.name).includes(filterQuery);
        if (!contentMatch && !nameMatch) li.classList.add('dimmed');
      }
      binderTilesList.appendChild(li);
    });
  }

  function buildTileItem(tile) {
    const li = document.createElement('li');
    li.className = 'tile-item';
    li.dataset.filename = tile.filename;
    if (editMode === 'tile' && tile.filename === currentTileFilename) {
      li.classList.add('active');
    }

    // Drag and drop
    li.draggable = true;
    li.addEventListener('dragstart', (ev) => {
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', tile.filename);
      li.classList.add('dragging');
    });
    li.addEventListener('dragend', () => {
      li.classList.remove('dragging');
      binderTilesList.querySelectorAll('.tile-item').forEach(el => el.classList.remove('drag-over'));
    });
    li.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
      li.classList.add('drag-over');
    });
    li.addEventListener('dragleave', () => {
      li.classList.remove('drag-over');
    });
    li.addEventListener('drop', async (ev) => {
      ev.preventDefault();
      li.classList.remove('drag-over');
      const draggedFilename = ev.dataTransfer.getData('text/plain');
      if (!draggedFilename || draggedFilename === tile.filename) return;

      const order = [...tilesOrder];
      const fromIdx = order.indexOf(draggedFilename);
      if (fromIdx === -1) return;
      order.splice(fromIdx, 1);
      const toIdx = order.indexOf(tile.filename);
      order.splice(toIdx, 0, draggedFilename);

      try {
        await api(`/api/story/${currentStoryId}/tiles/reorder`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ order })
        });
        tilesOrder = order;
        loadTilesList();
        renderPreview();
      } catch (e) {
        console.error('reorder failed', e);
      }
    });

    const nameSpan = document.createElement('span');
    nameSpan.className = 'tile-name';
    applyHighlight(nameSpan, tile.name, filterQuery);
    nameSpan.title = tile.filename;
    nameSpan.style.cursor = 'pointer';
    li.appendChild(nameSpan);

    const tagsContainer = document.createElement('span');
    tagsContainer.className = 'tile-keywords highlight-keywords';
    const tileTags = tileTagsCache[tile.filename] || [];
    for (const kw of tileTags) {
      const pill = document.createElement('span');
      pill.className = 'keyword-pill';
      pill.textContent = resolveKeywordLabel(kw);
      const style = keywordStyleFor(kw);
      pill.style.background = style.background;
      pill.style.color = style.color;
      pill.style.fontWeight = style.fontWeight;
      pill.style.fontStyle = style.fontStyle;
      tagsContainer.appendChild(pill);
    }
    li.appendChild(tagsContainer);

    const controls = document.createElement('div');
    controls.className = 'tile-controls';

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'btn-tile-delete';
    deleteBtn.innerHTML = '<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor"><path d="M5.5 5.5A.5.5 0 0 1 6 6v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm2.5 0a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm3 .5a.5.5 0 0 0-1 0v6a.5.5 0 0 0 1 0V6z"/><path fill-rule="evenodd" d="M14.5 3a1 1 0 0 1-1 1H13v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4h-.5a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1H6a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1h3.5a1 1 0 0 1 1 1v1zM4.118 4 4 4.059V13a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4.059L11.882 4H4.118zM2.5 3V2h11v1h-11z"/></svg>';
    deleteBtn.title = 'Delete tile';
    controls.appendChild(deleteBtn);

    li.appendChild(controls);

    nameSpan.addEventListener('click', () => openTile(tile.filename));

    deleteBtn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const ok = confirm(`Delete tile "${tile.name}"? This cannot be undone.`);
      if (!ok) return;
      try {
        const resp = await fetch(`/api/story/${currentStoryId}/tiles/${tile.filename}`, { method: 'DELETE', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        if (!resp.ok) throw new Error('delete tile failed');
        delete tilesCache[tile.filename];
        tilesOrder = tilesOrder.filter(f => f !== tile.filename);
        if (editMode === 'tile' && currentTileFilename === tile.filename) {
          editMode = null;
          currentTileFilename = null;
          editor.value = '';
          editor.disabled = true;
          editor.dataset.placeholder = 'select a tile to edit';
          updateStats('');
          updateBreadcrumb();
        }
        loadTilesList();
        renderPreview();
      } catch (e) {
        console.error('delete tile failed', e);
        alert('Delete tile failed');
      }
    });

    return li;
  }

  async function openTile(filename, lineIndex, { updateUrl = true } = {}) {
    if (!currentStoryId) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    await saveCurrent();
    editMode = 'tile';
    setMobileTab('write');
    currentTileFilename = filename;
    currentHighlightFilename = null;
    if (updateUrl) {
      history.pushState(
        { type: 'tile', storyName: currentStoryName, filename },
        '',
        `/${encodeURIComponent(currentStoryName)}/tile/${encodeURIComponent(filename.replace(/\.md$/, ''))}`
      );
    }
    if (binderTodoEntry) binderTodoEntry.classList.remove('active');
    const content = tilesCache[filename] || '';
    if (editor) {
      editor.disabled = false;
      setEditorContent(content);
      editor.dataset.placeholder = 'Start typing markdown...';
      // Position cursor at the specified line if provided
      if (typeof lineIndex === 'number' && lineIndex >= 0) {
        const lines = content.split('\n');
        let charPos = 0;
        for (let i = 0; i < lineIndex && i < lines.length; i++) {
          charPos += lines[i].length + 1; // +1 for the newline character
        }
        setCursorAtOffset(charPos);
      }
    }
    updateStats(getEditorText());
    updateBreadcrumb();
    updateEditorRuler();
    loadTilesList();
    loadHighlightsList();
    renderPreview();
    try { editor.focus(); } catch (e) {}
  }

  async function addTile() {
    if (!currentStoryId) return;
    try {
      const res = await api(`/api/story/${currentStoryId}/tiles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      if (res && res.filename) {
        tilesOrder.push(res.filename);
        tilesCache[res.filename] = '';
        await refreshFilterResults();
        loadTilesList();
        openTile(res.filename);
      }
    } catch (e) {
      console.error('add tile failed', e);
      alert('Add tile failed');
    }
  }

  // --- Binder: highlights list ---

  // Count occurrences of a highlight name across all tiles
  function countHighlightOccurrences(name) {
    if (!name) return 0;
    // Normalize both the name and tile text so \b works for non-ASCII chars (e.g. õ, é)
    const fullText = tilesOrder.map(f => normalizeSearch(tilesCache[f] || '')).join('\n\n');
    const escaped = normalizeSearch(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'gi');
    const matches = fullText.match(regex);
    return matches ? matches.length : 0;
  }

  // Get sorted highlights list based on current sort mode
  function getSortedHighlights() {
    const items = highlightsList.map(hl => ({
      ...hl,
      count: countHighlightOccurrences(hl.name)
    }));

    // If bubble keyword is active, partition by keyword membership
    if (highlightsBubbleKeyword) {
      const withKw = [];
      const withoutKw = [];
      items.forEach(hl => {
        const content = highlightsContentCache[hl.filename] || '';
        const keywords = extractKeywordsFromContent(content);
        if (keywords.some(k => k.toLowerCase() === highlightsBubbleKeyword.toLowerCase())) {
          withKw.push(hl);
        } else {
          withoutKw.push(hl);
        }
      });
      withKw.sort((a, b) => a.name.localeCompare(b.name));
      withoutKw.sort((a, b) => a.name.localeCompare(b.name));
      return [...withKw, ...withoutKw];
    }

    if (highlightsSortMode === 'most') {
      items.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    } else if (highlightsSortMode === 'least') {
      items.sort((a, b) => a.count - b.count || a.name.localeCompare(b.name));
    } else {
      // 'alpha' — default
      items.sort((a, b) => a.name.localeCompare(b.name));
    }
    return items;
  }

  function loadHighlightsList() {
    binderHighlightsList.innerHTML = '';
    if (!currentStoryId) return;
    const matchingHighlights = getMatchingHighlights(); // null = no filter
    const sorted = getSortedHighlights();
    if (sorted.length === 0) {
      const placeholder = document.createElement('li');
      placeholder.className = 'binder-placeholder';
      placeholder.textContent = 'No highlights yet';
      binderHighlightsList.appendChild(placeholder);
      return;
    }
    sorted.forEach(hl => {
      const li = buildHighlightItem(hl);
      if (matchingHighlights !== null) {
        const contentMatch = matchingHighlights.includes(hl.filename);
        const nameMatch = normalizeSearch(hl.name || '').includes(filterQuery);
        if (!contentMatch && !nameMatch) li.classList.add('dimmed');
      }
      binderHighlightsList.appendChild(li);
    });
  }

  function buildHighlightItem(hl) {
    const li = document.createElement('li');
    li.className = 'tile-item';
    li.dataset.filename = hl.filename;
    if (editMode === 'highlight' && hl.filename === currentHighlightFilename) {
      li.classList.add('active');
    }
    // No drag-and-drop for highlights

    const nameSpan = document.createElement('span');
    nameSpan.className = 'tile-name';
    applyHighlight(nameSpan, hl.name, filterQuery);
    nameSpan.title = hl.filename;
    nameSpan.style.cursor = 'pointer';
    li.appendChild(nameSpan);

    // Keyword pills from highlight content (clickable for bubble-to-top)
    const hlContent = highlightsContentCache[hl.filename] || '';
    const keywords = extractKeywordsFromContent(hlContent);
    if (keywords.length > 0) {
      const kwContainer = document.createElement('span');
      kwContainer.className = 'highlight-keywords';
      keywords.forEach(kw => {
        const pill = document.createElement('span');
        pill.className = 'keyword-pill';
        pill.textContent = resolveKeywordLabel(kw);
        pill.style.cursor = 'pointer';
        const style = keywordStyleFor(kw);
        pill.style.background = style.background;
        pill.style.color = style.color;
        pill.style.fontWeight = style.fontWeight;
        pill.style.fontStyle = style.fontStyle;
        pill.addEventListener('click', (ev) => {
          ev.stopPropagation();
          highlightsBubbleKeyword = kw;
          if (highlightsSortEl) highlightsSortEl.value = '';
          loadHighlightsList();
        });
        kwContainer.appendChild(pill);
      });
      li.appendChild(kwContainer);
    }

    // Occurrence count badge
    const countSpan = document.createElement('span');
    countSpan.className = 'highlight-count';
    const count = typeof hl.count === 'number' ? hl.count : countHighlightOccurrences(hl.name);
    countSpan.textContent = count;
    countSpan.title = `${count} occurrence${count !== 1 ? 's' : ''} in tiles`;
    li.appendChild(countSpan);

    const controls = document.createElement('div');
    controls.className = 'tile-controls';

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'btn-tile-delete';
    deleteBtn.innerHTML = '<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor"><path d="M5.5 5.5A.5.5 0 0 1 6 6v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm2.5 0a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm3 .5a.5.5 0 0 0-1 0v6a.5.5 0 0 0 1 0V6z"/><path fill-rule="evenodd" d="M14.5 3a1 1 0 0 1-1 1H13v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4h-.5a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1H6a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1h3.5a1 1 0 0 1 1 1v1zM4.118 4 4 4.059V13a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4.059L11.882 4H4.118zM2.5 3V2h11v1h-11z"/></svg>';
    deleteBtn.title = 'Delete highlight';
    controls.appendChild(deleteBtn);

    li.appendChild(controls);

    nameSpan.addEventListener('click', () => openHighlight(hl.filename));

    deleteBtn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const ok = confirm(`Delete highlight "${hl.name}"? This cannot be undone.`);
      if (!ok) return;
      try {
        const resp = await fetch(`/api/story/${currentStoryId}/highlights/${hl.filename}`, { method: 'DELETE', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        if (!resp.ok) throw new Error('delete highlight failed');
        if (editMode === 'highlight' && currentHighlightFilename === hl.filename) {
          editMode = null;
          currentHighlightFilename = null;
          editor.value = '';
          editor.disabled = true;
          editor.dataset.placeholder = 'select a tile or highlight to edit';
          updateStats('');
          updateBreadcrumb();
          renderPreview();
        }
        await fetchHighlightsList();
        loadHighlightsList();
      } catch (e) {
        console.error('delete highlight failed', e);
        alert('Delete highlight failed');
      }
    });

    return li;
  }

  async function openHighlight(filename, lineIndex, { updateUrl = true } = {}) {
    if (!currentStoryId) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    await saveCurrent();
    try {
      const res = await api(`/api/story/${currentStoryId}/highlights/${filename}`);
      editMode = 'highlight';
      setMobileTab('write');
      currentHighlightFilename = filename;
      currentTileFilename = null;
      if (updateUrl) {
        history.pushState(
          { type: 'highlight', storyName: currentStoryName, filename },
          '',
          `/${encodeURIComponent(currentStoryName)}/highlight/${encodeURIComponent(filename.replace(/\.md$/, ''))}`
        );
      }
      if (binderTodoEntry) binderTodoEntry.classList.remove('active');
      // Update tooltip cache with fresh content
      highlightsContentCache[filename] = res.content || '';
      if (editor) {
        editor.disabled = false;
        setEditorContent(res.content || '');
        editor.dataset.placeholder = 'Start typing markdown...';
        // Position cursor at the specified line if provided
        if (typeof lineIndex === 'number' && lineIndex >= 0) {
          const content = res.content || '';
          const lines = content.split('\n');
          let charPos = 0;
          for (let i = 0; i < lineIndex && i < lines.length; i++) {
            charPos += lines[i].length + 1;
          }
          setCursorAtOffset(charPos);
        }
      }
      updateStats(getEditorText());
      updateBreadcrumb();
      loadTilesList();
      loadHighlightsList();
      renderPreview();
      updateEditorRuler();
      try { editor.focus(); } catch (e) {}
    } catch (e) {
      console.error('load highlight failed', e);
      alert('Failed to load highlight');
    }
  }

  async function addHighlight() {
    if (!currentStoryId) return;
    try {
      const res = await api(`/api/story/${currentStoryId}/highlights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      if (res && res.filename) {
        await fetchHighlightsList();
        await refreshFilterResults();
        loadHighlightsList();
        openHighlight(res.filename);
      }
    } catch (e) {
      console.error('add highlight failed', e);
      alert('Add highlight failed');
    }
  }

  // --- Todo ---

  async function openTodo() {
    if (!currentStoryId) return;
    editMode = 'todo';
    setMobileTab('preview');
    currentTileFilename = null;
    currentHighlightFilename = null;
    if (editor) {
      editor.disabled = true;
      editor.value = '';
    }
    updateStats('');
    updateBreadcrumb();
    loadTilesList();
    loadHighlightsList();
    if (binderTodoEntry) binderTodoEntry.classList.add('active');
    updateEditorRuler();
    await renderTodo();
  }

  async function renderTodo() {
    if (!currentStoryId) return;
    try {
      const todos = await api(`/api/story/${currentStoryId}/todo`);
      const list = Array.isArray(todos) ? todos : [];

      // Update badge
      const uncheckedCount = list.filter(t => !t.checked).length;
      if (todoCountBadge) {
        if (list.length > 0) {
          todoCountBadge.textContent = uncheckedCount > 0 ? `${uncheckedCount}/${list.length}` : `✓ ${list.length}`;
          todoCountBadge.style.display = '';
        } else {
          todoCountBadge.style.display = 'none';
        }
      }

      if (editMode !== 'todo') return;

      if (list.length === 0) {
        preview.innerHTML = '<p style="color:#aaa;font-style:italic;padding:12px">No todo items found. Use - [ ] in any page to add one</p>';
        return;
      }

      // Render as interactive checklist
      const container = document.createElement('div');
      container.style.padding = '12px';

      list.forEach((item) => {
        const row = document.createElement('div');
        row.classList.add('todo-item');
        row.style.display = 'flex';
        row.style.alignItems = 'flex-start';
        row.style.gap = '8px';
        row.style.marginBottom = '8px';
        row.style.opacity = item.checked ? '0.5' : '1';

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = item.checked;
        cb.style.marginTop = '3px';
        cb.style.cursor = 'pointer';
        cb.style.flexShrink = '0';

        cb.addEventListener('change', async () => {
          try {
            await api(`/api/story/${currentStoryId}/todo/toggle`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ directory: item.directory, filename: item.filename, lineIndex: item.lineIndex, checked: cb.checked })
            });
            // Refresh tile cache for the affected tile
            try {
              const res = await api(`/api/story/${currentStoryId}/${item.directory}/${item.filename}`);
              tilesCache[item.filename] = res.content || '';
            } catch (e) { /* ignore */ }
            await renderTodo();
          } catch (e) {
            console.error('todo toggle failed', e);
            cb.checked = !cb.checked; // revert
          }
        });

        const label = document.createElement('span');
        label.textContent = item.text;
        label.style.fontSize = '14px';
        label.style.lineHeight = '1.5';
        if (item.checked) label.style.textDecoration = 'line-through';

        const source = document.createElement('span');
        source.textContent = item.filename.replace(/\.md$/, '');
        source.style.fontSize = '11px';
        source.style.color = '#aaa';
        source.style.marginLeft = 'auto';
        source.style.paddingLeft = '8px';
        source.style.flexShrink = '0';
        source.style.cursor = 'pointer';

        if (item.directory === 'highlights') {
          source.style.fontStyle = 'italic';
          source.addEventListener('click', () => openHighlight(item.filename, item.lineIndex));
        } else {
          source.addEventListener('click', () => openTile(item.filename, item.lineIndex));
        }

        // Make the label (todo text) also clickable to navigate to the line
        label.style.cursor = 'pointer';
        if (item.directory === 'highlights') {
          label.addEventListener('click', () => openHighlight(item.filename, item.lineIndex));
        } else {
          label.addEventListener('click', () => openTile(item.filename, item.lineIndex));
        }
 
        row.appendChild(cb);
        row.appendChild(label);
        row.appendChild(source);
        container.appendChild(row);
      });

      preview.innerHTML = '';
      preview.appendChild(container);
    } catch (e) {
      console.error('render todo failed', e);
    }
  }

  async function refreshTodoBadge() {
    if (!currentStoryId) return;
    try {
      const todos = await api(`/api/story/${currentStoryId}/todo`);
      const list = Array.isArray(todos) ? todos : [];
      const uncheckedCount = list.filter(t => !t.checked).length;
      if (todoCountBadge) {
        if (list.length > 0) {
          todoCountBadge.textContent = uncheckedCount > 0 ? `${uncheckedCount}/${list.length}` : `✓ ${list.length}`;
          todoCountBadge.style.display = '';
        } else {
          todoCountBadge.style.display = 'none';
        }
      }
    } catch (e) { /* ignore */ }
  }



  function updateBreadcrumb() {
    const storyLabel = currentStoryName || '';
    let itemLabel = '';
    let itemRenameHandler = null;
    if (editMode === 'tile' && currentTileFilename) {
      itemLabel = tileNamesCache[currentTileFilename] || currentTileFilename.replace(/\.md$/, '');
      itemRenameHandler = renameCurrentTile;
    } else if (editMode === 'highlight' && currentHighlightFilename) {
      itemLabel = highlightNamesCache[currentHighlightFilename] || currentHighlightFilename.replace(/\.md$/, '');
      itemRenameHandler = renameCurrentHighlight;
    } else if (editMode === 'todo') {
      itemLabel = 'Todo';
    }

    // Build interactive breadcrumb in the header
    if (openStoryEl) {
      openStoryEl.innerHTML = '';
      if (storyLabel) {
        const storySpan = document.createElement('span');
        storySpan.textContent = storyLabel;
        storySpan.className = 'breadcrumb-part';
        storySpan.title = 'Click to rename story';
        storySpan.addEventListener('click', renameCurrentStory);
        openStoryEl.appendChild(storySpan);
      }
      if (itemLabel) {
        openStoryEl.appendChild(document.createTextNode(' \u203A '));
        const itemSpan = document.createElement('span');
        itemSpan.textContent = itemLabel;
        if (itemRenameHandler) {
          itemSpan.className = 'breadcrumb-part';
          itemSpan.title = 'Click to rename';
          itemSpan.addEventListener('click', itemRenameHandler);
        }
        openStoryEl.appendChild(itemSpan);
      }
    }

    const breadcrumb = itemLabel ? `${storyLabel} \u203A ${itemLabel}` : storyLabel;
    if (currentName) currentName.textContent = breadcrumb;
  }

  async function renameCurrentStory() {
    if (!currentStoryId) return;
    const newName = prompt('Story name', currentStoryName);
    if (!newName || newName === currentStoryName) return;
    try {
      await api(`/api/rename/${currentStoryId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName })
      });
      currentStoryName = newName;
      applyHighlight(binderStoryName, newName, filterQuery);
      // Update URL: swap the story-name segment
      const s = history.state;
      if (s && s.storyName) {
        let newPath;
        if (s.type === 'tile' && s.filename) {
          newPath = `/${encodeURIComponent(newName)}/tile/${encodeURIComponent(s.filename.replace(/\.md$/, ''))}`;
        } else if (s.type === 'highlight' && s.filename) {
          newPath = `/${encodeURIComponent(newName)}/highlight/${encodeURIComponent(s.filename.replace(/\.md$/, ''))}`;
        }
        if (newPath) history.replaceState({ ...s, storyName: newName }, '', newPath);
      }
      await loadList();
      updateBreadcrumb();
    } catch (e) {
      console.error('rename story failed', e);
      alert('Rename failed');
    }
  }

  async function renameCurrentTile() {
    if (!currentStoryId || !currentTileFilename) return;
    const displayName = tileNamesCache[currentTileFilename] || currentTileFilename.replace(/\.md$/, '');
    const newName = prompt('Tile name', displayName);
    if (!newName) return;
    try {
      const res = await api(`/api/story/${currentStoryId}/tiles/${currentTileFilename}/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName })
      });
      if (res.filename && res.filename !== currentTileFilename) {
        const content = tilesCache[currentTileFilename] || '';
        delete tilesCache[currentTileFilename];
        delete tileNamesCache[currentTileFilename];
        tilesCache[res.filename] = content;
        const idx = tilesOrder.indexOf(currentTileFilename);
        if (idx !== -1) tilesOrder[idx] = res.filename;
        currentTileFilename = res.filename;
      }
      tileNamesCache[res.filename || currentTileFilename] = res.name || newName;
      updateBreadcrumb();
      await refreshFilterResults();
      loadTilesList();
      openTile(res.filename || currentTileFilename);
    } catch (e) {
      console.error('rename tile failed', e);
      alert('Rename failed');
    }
  }

  async function renameCurrentHighlight() {
    if (!currentStoryId || !currentHighlightFilename) return;
    const displayName = highlightNamesCache[currentHighlightFilename] || currentHighlightFilename.replace(/\.md$/, '');
    const newName = prompt('Highlight name', displayName);
    if (!newName) return;
    try {
      const res = await api(`/api/story/${currentStoryId}/highlights/${currentHighlightFilename}/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName })
      });
      if (res.filename) {
        const escapedOld = displayName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const replaceRegex = new RegExp(`\\b${escapedOld}\\b`, 'gi');
        for (const tf of tilesOrder) {
          if (tilesCache[tf]) {
            tilesCache[tf] = tilesCache[tf].replace(replaceRegex, (match) => {
              if (match === match.toUpperCase()) return newName.toUpperCase();
              if (match[0] === match[0].toUpperCase()) return newName.charAt(0).toUpperCase() + newName.slice(1);
              return newName.toLowerCase();
            });
          }
        }
        if (res.filename !== currentHighlightFilename) {
          const cachedContent = highlightsContentCache[currentHighlightFilename];
          if (cachedContent !== undefined) {
            highlightsContentCache[res.filename] = cachedContent;
            delete highlightsContentCache[currentHighlightFilename];
          }
          currentHighlightFilename = res.filename;
        }
      }
      await fetchHighlightsList();
      await refreshFilterResults();
      loadHighlightsList();
      renderPreview();
      openHighlight(res.filename || currentHighlightFilename);
    } catch (e) {
      console.error('rename highlight failed', e);
      alert('Rename failed');
    }
  }

  // --- Autosave ---

  async function saveCurrent() {
    if (!currentStoryId) return;
    if (saveInFlight) return;
    saveInFlight = true;
    try {
      if (editMode === 'tile' && currentTileFilename) {
        await fetch(`/api/story/${currentStoryId}/tiles/${currentTileFilename}/save`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          body: JSON.stringify({ content: getEditorText() })
        });
      } else if (editMode === 'highlight' && currentHighlightFilename) {
        await fetch(`/api/story/${currentStoryId}/highlights/${currentHighlightFilename}/save`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          body: JSON.stringify({ content: getEditorText() })
        });
      }
    } catch (e) {
      console.error('autosave failed', e);
    } finally {
      saveInFlight = false;
    }
  }

  // --- Event listeners ---

  editor.addEventListener('input', () => {
    const text = getEditorText();

    // Update cache and refresh highlights counts when editing tiles
    if (editMode === 'tile' && currentTileFilename) {
      tilesCache[currentTileFilename] = text;
      const prevTags = tileTagsCache[currentTileFilename] || [];
      const newTags = extractKeywordsFromContent(text);
      tileTagsCache[currentTileFilename] = newTags;
      if (prevTags.join(',') !== newTags.join(',')) updateTileItemTags(currentTileFilename);
      loadHighlightsList();
      refreshTodoBadge();
    }

    updateStats(text);

    // Update tooltip cache when editing a highlight and refresh menu (keywords may change)
    if (editMode === 'highlight' && currentHighlightFilename) {
      highlightsContentCache[currentHighlightFilename] = text;
      loadHighlightsList();
    }

    renderPreview();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveCurrent, 400);
    updateEditorRuler();
  });

  editor.addEventListener('scroll', () => {
    updateRulerViewport();
  });

  editor.addEventListener('dblclick', () => {
    if (editMode) {
      renderPreview();
      scrollPreviewToCursorPosition();
      setTimeout(scrollPreviewToCursorPosition, 150);
    }
  });
  editor.addEventListener('keyup', (ev) => {
    if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(ev.key)) {
      if (editMode) {
        renderPreview();
        if (['Home','End','PageUp','PageDown'].includes(ev.key)) {
          scrollPreviewToCursorPosition();
          setTimeout(scrollPreviewToCursorPosition, 150);
        }
      }
    }
  });

  editor.addEventListener('keydown', (ev) => {
    if (!currentStoryId || (editMode !== 'tile' && editMode !== 'highlight')) return;
    const goNext = (ev.altKey && ev.key === 'ArrowDown') || (ev.ctrlKey && ev.key === ']');
    const goPrev = (ev.altKey && ev.key === 'ArrowUp')   || (ev.ctrlKey && ev.key === '[');
    if (!goNext && !goPrev) return;
    const sortedHL = getSortedHighlights();
    if (tilesOrder.length + sortedHL.length < 2) return;
    ev.preventDefault();
    const scrollTile = () => {
      const a = document.querySelector('#binder-tiles-list .tile-item.active');
      if (a) a.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    const scrollHL = () => {
      const a = document.querySelector('#binder-highlights-list .tile-item.active');
      if (a) a.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    if (editMode === 'tile') {
      const idx = tilesOrder.indexOf(currentTileFilename);
      if (idx === -1) return;
      if (goNext) {
        if (idx < tilesOrder.length - 1) openTile(tilesOrder[idx + 1]).then(scrollTile);
        else if (sortedHL.length > 0)    openHighlight(sortedHL[0].filename).then(scrollHL);
      } else {
        if (idx > 0)                     openTile(tilesOrder[idx - 1]).then(scrollTile);
        else if (sortedHL.length > 0)    openHighlight(sortedHL[sortedHL.length - 1].filename).then(scrollHL);
      }
    } else {
      const idx = sortedHL.findIndex(h => h.filename === currentHighlightFilename);
      if (idx === -1) return;
      if (goNext) {
        if (idx < sortedHL.length - 1)   openHighlight(sortedHL[idx + 1].filename).then(scrollHL);
        else if (tilesOrder.length > 0)  openTile(tilesOrder[0]).then(scrollTile);
      } else {
        if (idx > 0)                     openHighlight(sortedHL[idx - 1].filename).then(scrollHL);
        else if (tilesOrder.length > 0)  openTile(tilesOrder[tilesOrder.length - 1]).then(scrollTile);
      }
    }
  });

  btnNew.addEventListener('click', createStory);
  btnBack.addEventListener('click', () => {
    showStoryList();
    loadList();
  });

  // Filter input: debounced, resets on clear
  if (filterInputEl) {
    let filterDebounce = null;
    filterInputEl.addEventListener('input', () => {
      const hasValue = filterInputEl.value.trim().length > 0;
      filterInputEl.style.background = hasValue ? '#f0c000' : '';
      filterInputEl.style.color = hasValue ? '#000' : '';
      if (filterClearEl) filterClearEl.style.display = hasValue ? '' : 'none';
      clearTimeout(filterDebounce);
      filterDebounce = setTimeout(() => applyFilter(filterInputEl.value), 300);
    });
  }
  if (filterClearEl) {
    filterClearEl.addEventListener('click', () => {
      filterInputEl.value = '';
      filterInputEl.style.background = '';
      filterInputEl.style.color = '';
      filterClearEl.style.display = 'none';
      filterInputEl.focus();
      applyFilter('');
    });
  }
  btnAddTile.addEventListener('click', addTile);
  btnAddHighlight.addEventListener('click', addHighlight);

  // Todo entry click
  if (binderTodoEntry) {
    binderTodoEntry.addEventListener('click', openTodo);
  }

  // Highlights sort selector
  if (highlightsSortEl) {
    highlightsSortEl.addEventListener('change', () => {
      highlightsSortMode = highlightsSortEl.value || 'alpha';
      highlightsBubbleKeyword = null; // clear bubble when user picks a sort
      loadHighlightsList();
    });
  }

  // Highlights render toggle (button)
  if (toggleHighlightsEl) {
    toggleHighlightsEl.addEventListener('click', () => {
      highlightsRenderEnabled = !highlightsRenderEnabled;
      toggleHighlightsEl.textContent = highlightsRenderEnabled ? 'Highlights \u2713' : 'Highlights \u2717';
      toggleHighlightsEl.style.background = highlightsRenderEnabled ? '#e3ecff' : '#f5f5f5';
      toggleHighlightsEl.style.color = highlightsRenderEnabled ? '#2b7cff' : '#888';
      renderPreview();
    });
  }

  // --- Context menu ---

  const contextMenu = $('context-menu');

  function showContextMenu(x, y) {
    contextMenu.style.display = 'block';
    // Ensure menu stays within viewport
    const menuRect = contextMenu.getBoundingClientRect();
    const maxX = window.innerWidth - menuRect.width - 4;
    const maxY = window.innerHeight - menuRect.height - 4;
    contextMenu.style.left = Math.min(x, maxX) + 'px';
    contextMenu.style.top = Math.min(y, maxY) + 'px';
  }

  function hideContextMenu() {
    contextMenu.style.display = 'none';
  }

  let contextMenuRange = null;

  editor.addEventListener('contextmenu', (ev) => {
    if (editor.disabled) return; // don't show if no file open
    ev.preventDefault();
    contextMenuRange = { start: editor.selectionStart, end: editor.selectionEnd };
    const hasSelection = contextMenuRange.start !== contextMenuRange.end;
    contextMenu.querySelectorAll('li').forEach(li => {
      const action = li.dataset.action;
      if (action === 'insert-table' || action === 'insert-picture') {
        li.classList.toggle('disabled', hasSelection);
      } else if (action === 'insert-link' || action === 'create-highlight') {
        li.classList.toggle('disabled', !hasSelection);
      }
      // insert-keyword is always enabled
    });
    showContextMenu(ev.clientX, ev.clientY);
  });

  // --- Clipboard image paste ---
  editor.addEventListener('paste', async (ev) => {
    if (editor.disabled || !currentStoryId) return;
    const items = ev.clipboardData && ev.clipboardData.items;
    if (!items) return;

    let imageItem = null;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) { imageItem = items[i]; break; }
    }
    if (!imageItem) return; // not an image — let default text paste proceed

    ev.preventDefault();

    const mimeToExt = {
      'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif',
      'image/webp': '.webp', 'image/bmp': '.bmp', 'image/svg+xml': '.svg',
      'image/avif': '.avif', 'image/tiff': '.tiff',
    };
    const ext = mimeToExt[imageItem.type] || '.png';

    // Capture cursor position before async work displaces focus
    const cursorPos = getEditorCursorOffset();

    // Find next available picture-N name
    let filename;
    try {
      const listRes = await api(`/api/story/${currentStoryId}/pictures`);
      const existing = new Set((listRes.files || []).map(f => f.toLowerCase()));
      let n = 1;
      while (existing.has(`picture-${n}${ext}`)) n++;
      filename = `picture-${n}${ext}`;
    } catch (_) {
      filename = `picture-1${ext}`;
    }

    const blob = imageItem.getAsFile();
    if (!blob) return;

    const reader = new FileReader();
    reader.onload = async () => {
      const base64 = reader.result.split(',')[1];
      pictureInsertRange = { start: cursorPos, end: cursorPos };
      await uploadPictureData(filename, base64);
    };
    reader.readAsDataURL(blob);
  });

  document.addEventListener('click', (ev) => {
    if (!contextMenu.contains(ev.target)) {
      hideContextMenu();
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') hideContextMenu();
  });

  contextMenu.addEventListener('click', (ev) => {
    const li = ev.target.closest('li');
    if (!li) return;
    if (li.classList.contains('disabled')) return; // don't act on disabled items
    const action = li.dataset.action;
    if (!action) return;
    hideContextMenu();

    if (action === 'insert-table') {
      insertTable();
    } else if (action === 'insert-link') {
      insertLink();
    } else if (action === 'insert-picture') {
      insertPicture();
    } else if (action === 'insert-keyword') {
      insertKeyword();
    } else if (action === 'create-highlight') {
      createHighlightFromSelection();
    }
  });

  function insertTable() {
    const sel = contextMenuRange || { start: editor.selectionStart, end: editor.selectionEnd };
    contextMenuRange = null;
    const table = '\n| Col 1 | Col 2 | Col 3 |\n|-------|-------|-------|\n|       |       |       |\n|       |       |       |\n';
    editorInsertAt(table, sel.start, sel.end);
  }

  // --- Insert Keyword ---

  function insertKeyword() {
    const sel = contextMenuRange || { start: editor.selectionStart, end: editor.selectionEnd };
    contextMenuRange = null;
    const hasSelection = sel.start !== sel.end;
    if (hasSelection) {
      const selText = getEditorText().slice(sel.start, sel.end);
      editorInsertAt('‡' + selText, sel.start, sel.end);
    } else {
      const keyword = prompt('Keyword text:');
      if (!keyword) return;
      editorInsertAt('‡' + keyword, sel.start, sel.end);
    }
  }

  // --- Create Highlight from selection ---

  async function createHighlightFromSelection() {
    if (!currentStoryId) return;
    const sel = contextMenuRange;
    contextMenuRange = null;
    const selectedText = (sel && sel.start !== sel.end)
      ? getEditorText().slice(sel.start, sel.end).trim()
      : '';
    const name = selectedText || 'New Highlight';

    try {
      // Create highlight with a sanitized name based on selected text
      const res = await api(`/api/story/${currentStoryId}/highlights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      if (res && res.filename) {
        // Rename it to the selected text
        const renameRes = await api(`/api/story/${currentStoryId}/highlights/${res.filename}/rename`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name })
        });
        const finalFilename = (renameRes && renameRes.filename) ? renameRes.filename : res.filename;
        await fetchHighlightsList();
        loadHighlightsList();
        openHighlight(finalFilename);
      }
    } catch (e) {
      console.error('create highlight from selection failed', e);
      alert('Failed to create highlight');
    }
  }

  // --- Insert Link ---

  function insertLink() {
    const sel = contextMenuRange;
    contextMenuRange = null;
    if (!sel || sel.start === sel.end) return;
    const selectedText = getEditorText().slice(sel.start, sel.end);
    if (!selectedText) return;
    const linkUrl = prompt(`URL for "${selectedText}":`, 'https://');
    if (!linkUrl) return;
    editorInsertAt(`[${selectedText}](${linkUrl})`, sel.start, sel.end);
  }

  // --- Insert Picture (dialog-based) ---

  const picDialogOverlay = $('picture-dialog-overlay');
  const picDialogName = $('picture-dialog-name');
  const picDialogUrl = $('picture-dialog-url');
  const picDialogFile = $('picture-dialog-file');
  const picDialogCancel = $('picture-dialog-cancel');
  const picDialogOk = $('picture-dialog-ok');
  let pictureInsertRange = null;

  function openPictureDialog() {
    picDialogName.value = '';
    picDialogUrl.value = '';
    picDialogFile.value = '';
    pictureInsertRange = contextMenuRange;
    contextMenuRange = null;
    picDialogOverlay.style.display = '';
    picDialogName.focus();
  }

  function closePictureDialog() {
    picDialogOverlay.style.display = 'none';
  }

  function insertPicture() {
    if (!currentStoryId) return;
    openPictureDialog();
  }

  picDialogCancel.addEventListener('click', closePictureDialog);
  picDialogOverlay.addEventListener('click', (ev) => {
    if (ev.target === picDialogOverlay) closePictureDialog();
  });

  picDialogOk.addEventListener('click', async () => {
    let baseName = picDialogName.value.trim();
    const urlValue = picDialogUrl.value.trim();
    const fileValue = picDialogFile.files[0];

    // Determine source: file takes priority over URL
    let extension = '';
    let source = null; // 'file' or 'url'

    if (fileValue) {
      source = 'file';
      // Get extension from the uploaded file
      const parts = fileValue.name.split('.');
      extension = parts.length > 1 ? '.' + parts.pop().toLowerCase() : '';
      // Derive name from file if not provided
      if (!baseName) {
        baseName = parts.join('.'); // remaining parts after removing extension
      }
    } else if (urlValue) {
      source = 'url';
      // Try to extract extension from URL
      try {
        const urlPath = new URL(urlValue).pathname;
        const urlParts = urlPath.split('/').pop().split('.');
        extension = urlParts.length > 1 ? '.' + urlParts.pop().toLowerCase() : '.png';
        // Derive name from URL if not provided
        if (!baseName) {
          const urlFilename = urlParts.join('.');
          baseName = (urlFilename && urlFilename.length > 1 && !/^[?&]/.test(urlFilename)) ? urlFilename : 'image';
        }
      } catch (e) {
        extension = '.png';
        if (!baseName) baseName = 'image';
      }
    } else {
      alert('Please upload a file or provide a URL.');
      return;
    }

    // Final fallback
    if (!baseName) baseName = 'image';

    const fullFilename = baseName + extension;

    // Check if file exists
    try {
      const check = await api(`/api/story/${currentStoryId}/pictures/${encodeURIComponent(fullFilename)}/exists`);
      if (check.exists) {
        const overwrite = confirm(`A picture named "${fullFilename}" already exists. Overwrite?`);
        if (!overwrite) return;
      }
    } catch (e) {
      // proceed
    }

    closePictureDialog();

    if (source === 'file') {
      // Read file as base64 and upload
      const reader = new FileReader();
      reader.onload = async () => {
        const base64 = reader.result.split(',')[1];
        await uploadPictureData(fullFilename, base64);
      };
      reader.readAsDataURL(fileValue);
    } else if (source === 'url') {
      await uploadPictureFromUrl(fullFilename, urlValue);
    }
  });

  async function uploadPictureData(name, base64Data) {
    if (!currentStoryId) return;
    try {
      const res = await api(`/api/story/${currentStoryId}/pictures`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, data: base64Data })
      });
      if (res.ok && res.path) {
        insertPictureMarkdown(name, res.path);
      } else {
        alert('Failed to upload picture');
      }
    } catch (e) {
      console.error('upload picture failed', e);
      alert('Failed to upload picture');
    }
  }

  async function uploadPictureFromUrl(name, url, overwrite) {
    if (!currentStoryId) return;
    try {
      const res = await api(`/api/story/${currentStoryId}/pictures`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, url, overwrite: !!overwrite })
      });
      if (res.ok && res.path) {
        insertPictureMarkdown(res.filename || name, res.path);
      } else if (res.error && res.error.startsWith('EXISTS:')) {
        // Server detected file already exists after extension correction
        const existingFilename = res.error.substring(7);
        const doOverwrite = confirm(`A picture named "${existingFilename}" already exists. Overwrite?`);
        if (doOverwrite) {
          await uploadPictureFromUrl(name, url, true);
        }
      } else {
        alert(res.error || 'Failed to upload picture from URL');
      }
    } catch (e) {
      console.error('upload picture from URL failed', e);
      alert('Failed to upload picture from URL');
    }
  }

  function insertPictureMarkdown(altText, picPath) {
    const md = `\n![${altText}](${picPath})\n`;
    const sel = pictureInsertRange || { start: getEditorCursorOffset(), end: getEditorCursorOffset() };
    pictureInsertRange = null;
    editorInsertAt(md, sel.start, sel.end);
  }

  // --- Speech to text ---

  const btnMic = $('btn-mic');
  const speechLangEl = $('speech-lang');
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let speechRecognition = null;
  let speechActive = false;
  let speechGhostStart = null; // cursor position where ghost text starts
  let speechGhostLen = 0; // length of current ghost (interim) text

  // Disable if not supported
  if (!SpeechRecognition) {
    if (btnMic) btnMic.disabled = true;
    if (speechLangEl) speechLangEl.disabled = true;
  }

  function speechInsertText(text, isFinal) {
    if (!editor || editor.disabled) return;

    // Remove previous ghost text if any
    if (speechGhostStart !== null && speechGhostLen > 0) {
      const full = getEditorText();
      editor.value = full.substring(0, speechGhostStart) + full.substring(speechGhostStart + speechGhostLen);
      setCursorAtOffset(speechGhostStart);
      speechGhostLen = 0;
    }

    if (!text) return;

    const pos = speechGhostStart !== null ? speechGhostStart : getEditorCursorOffset();
    const full = getEditorText();
    editor.value = full.substring(0, pos) + text + full.substring(pos);

    if (isFinal) {
      // Move cursor after the inserted text
      setCursorAtOffset(pos + text.length);
      speechGhostStart = null;
      speechGhostLen = 0;
      // Trigger input event for autosave/preview
      editor.dispatchEvent(new Event('input'));
    } else {
      // Ghost text: keep track of position and length
      speechGhostStart = pos;
      speechGhostLen = text.length;
      // Place cursor at end of ghost for visual feedback
      setCursorAtOffset(pos + text.length);
    }
  }

  function startSpeech() {
    if (!SpeechRecognition || speechActive) return;
    const recognition = new SpeechRecognition();
    speechRecognition = recognition;
    recognition.lang = speechLangEl ? speechLangEl.value : 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;

    // Save cursor position for ghost insertion
    speechGhostStart = getEditorCursorOffset();
    speechGhostLen = 0;

    recognition.onresult = (event) => {
      let interimTranscript = '';
      let finalTranscript = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalTranscript += transcript;
        } else {
          interimTranscript += transcript;
        }
      }

      if (finalTranscript) {
        speechInsertText(finalTranscript, true);
        // Update ghost start for next phrase
        speechGhostStart = getEditorCursorOffset();
        speechGhostLen = 0;
      } else if (interimTranscript) {
        speechInsertText(interimTranscript, false);
      }
    };

    recognition.onerror = (event) => {
      console.warn('Speech recognition error', event.error);
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        stopSpeech();
      }
    };

    recognition.onend = () => {
      // Only restart if this instance is still the active one — prevents a stale
      // onend from a previous session killing a newly started session.
      if (speechActive && speechRecognition === recognition) {
        try { recognition.start(); } catch (e) { stopSpeech(); }
      }
    };

    try {
      recognition.start();
      speechActive = true;
      if (btnMic) btnMic.classList.add('active');
    } catch (e) {
      console.error('Failed to start speech recognition', e);
    }
  }

  function stopSpeech() {
    speechActive = false;
    if (speechRecognition) {
      try { speechRecognition.stop(); } catch (e) {}
      speechRecognition = null;
    }
    if (btnMic) btnMic.classList.remove('active');
    // Clear any remaining ghost text
    if (speechGhostStart !== null && speechGhostLen > 0) {
      const full = getEditorText();
      editor.value = full.substring(0, speechGhostStart) + full.substring(speechGhostStart + speechGhostLen);
      setCursorAtOffset(speechGhostStart);
    }
    speechGhostStart = null;
    speechGhostLen = 0;
  }

  if (btnMic && SpeechRecognition) {
    btnMic.addEventListener('click', () => {
      if (speechActive) {
        stopSpeech();
      } else {
        startSpeech();
      }
    });
  }

  // --- Global Todo ---

  async function refreshGlobalTodoBadge() {
    try {
      const todos = await api('/api/todo');
      const list = Array.isArray(todos) ? todos : [];
      const uncheckedCount = list.filter(t => !t.checked).length;
      if (globalTodoCountBadge) {
        if (list.length > 0) {
          globalTodoCountBadge.textContent = uncheckedCount > 0 ? `${uncheckedCount}/${list.length}` : `\u2713 ${list.length}`;
          globalTodoCountBadge.style.display = '';
        } else {
          globalTodoCountBadge.style.display = 'none';
        }
      }
    } catch (e) { /* ignore */ }
  }

  async function openGlobalTodo() {
    globalTodoActive = true;
    setMobileTab('preview');
    if (globalTodoEntry) globalTodoEntry.classList.add('active');
    if (editor) {
      editor.disabled = true;
      editor.value = '';
    }
    updateStats('');
    if (openStoryEl) openStoryEl.textContent = 'Todo';
    if (currentName) currentName.textContent = 'Todo';
    await renderGlobalTodo();
  }

  async function renderGlobalTodo() {
    try {
      const todos = await api('/api/todo');
      const list = Array.isArray(todos) ? todos : [];

      // Update badge
      const uncheckedCount = list.filter(t => !t.checked).length;
      if (globalTodoCountBadge) {
        if (list.length > 0) {
          globalTodoCountBadge.textContent = uncheckedCount > 0 ? `${uncheckedCount}/${list.length}` : `\u2713 ${list.length}`;
          globalTodoCountBadge.style.display = '';
        } else {
          globalTodoCountBadge.style.display = 'none';
        }
      }

      if (!globalTodoActive) return;

      if (list.length === 0) {
        preview.innerHTML = '<p style="color:#aaa;font-style:italic;padding:12px">No todo items found across any story.</p>';
        return;
      }

      // Render as interactive checklist grouped by story
      const container = document.createElement('div');
      container.style.padding = '12px';

      let lastStoryId = null;

      list.forEach((item) => {
        // Add story header when story changes
        if (item.storyId !== lastStoryId) {
          lastStoryId = item.storyId;
          const header = document.createElement('div');
          header.style.fontSize = '12px';
          header.style.fontWeight = '600';
          header.style.color = '#666';
          header.style.marginTop = lastStoryId === list[0].storyId ? '0' : '14px';
          header.style.marginBottom = '6px';
          header.style.paddingBottom = '4px';
          header.style.borderBottom = '1px solid #eee';
          header.style.cursor = 'pointer';
          header.textContent = item.storyName || 'Untitled';
          header.addEventListener('click', () => showBinder(item.storyId, item.storyName));
          container.appendChild(header);
        }

        const row = document.createElement('div');
        row.classList.add('todo-item');
        row.style.display = 'flex';
        row.style.alignItems = 'flex-start';
        row.style.gap = '8px';
        row.style.marginBottom = '8px';
        row.style.opacity = item.checked ? '0.5' : '1';

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = item.checked;
        cb.style.marginTop = '3px';
        cb.style.cursor = 'pointer';
        cb.style.flexShrink = '0';

        cb.addEventListener('change', async () => {
          try {
            await api(`/api/story/${item.storyId}/todo/toggle`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ directory: item.directory, filename: item.filename, lineIndex: item.lineIndex, checked: cb.checked })
            });
            await renderGlobalTodo();
          } catch (e) {
            console.error('global todo toggle failed', e);
            cb.checked = !cb.checked; // revert
          }
        });

        const label = document.createElement('span');
        label.textContent = item.text;
        label.style.fontSize = '14px';
        label.style.lineHeight = '1.5';
        label.style.cursor = 'pointer';
        if (item.checked) label.style.textDecoration = 'line-through';

        const source = document.createElement('span');
        source.textContent = (item.storyName || 'Untitled') + ' \u2013 ' + item.filename.replace(/\.md$/, '');
        source.style.fontSize = '11px';
        source.style.color = '#aaa';
        source.style.marginLeft = 'auto';
        source.style.paddingLeft = '8px';
        source.style.flexShrink = '0';
        source.style.cursor = 'pointer';
        if (item.directory === 'highlights') source.style.fontStyle = 'italic';

        // Navigate to the story and file on click
        const navigateToItem = async () => {
          await showBinder(item.storyId, item.storyName);
          if (item.directory === 'highlights') {
            await openHighlight(item.filename, item.lineIndex);
          } else {
            openTile(item.filename, item.lineIndex);
          }
        };

        label.addEventListener('click', navigateToItem);
        source.addEventListener('click', navigateToItem);

        row.appendChild(cb);
        row.appendChild(label);
        row.appendChild(source);
        container.appendChild(row);
      });

      preview.innerHTML = '';
      preview.appendChild(container);
    } catch (e) {
      console.error('render global todo failed', e);
    }
  }

  // Global todo entry click
  if (globalTodoEntry) {
    globalTodoEntry.addEventListener('click', openGlobalTodo);
  }

  // --- Mobile tab navigation ---

  function setMobileTab(tab) {
    if (window.innerWidth > 600) return;
    document.body.classList.remove('mobile-tab-files', 'mobile-tab-write', 'mobile-tab-preview');
    document.body.classList.add('mobile-tab-' + tab);
    document.querySelectorAll('.mobile-tab-btn').forEach(function(btn) {
      btn.classList.toggle('active', btn.id === 'mobile-tab-' + tab);
    });
  }

  ['files', 'write', 'preview'].forEach(function(tab) {
    var btn = $('mobile-tab-' + tab);
    if (btn) btn.addEventListener('click', function() {
      setMobileTab(tab);
      if (tab === 'preview') renderPreview();
    });
  });

  window.addEventListener('resize', function() {
    if (window.innerWidth <= 600) {
      var hasTab = ['files', 'write', 'preview'].some(function(t) {
        return document.body.classList.contains('mobile-tab-' + t);
      });
      if (!hasTab) setMobileTab('files');
    } else {
      document.body.classList.remove('mobile-tab-files', 'mobile-tab-write', 'mobile-tab-preview');
      document.querySelectorAll('.mobile-tab-btn').forEach(function(b) { b.classList.remove('active'); });
      if (window.innerWidth > 900) {
        var menuEl = document.getElementById('menu');
        var editorPaneEl = document.getElementById('editor-pane');
        if (menuEl) menuEl.style.height = '';
        if (editorPaneEl) { editorPaneEl.style.height = ''; editorPaneEl.style.flex = ''; }
      }
    }
  });

  // --- URL-based navigation ---
  window.addEventListener('popstate', async (event) => {
    const state = event.state;
    if (!state || state.type === 'story-list') {
      showStoryList({ updateUrl: false });
      return;
    }
    if (state.type === 'tile' && state.storyName && state.filename) {
      if (state.storyName !== currentStoryName) {
        const story = cachedStoryList.find(s => s.name === state.storyName);
        if (!story) { showStoryList({ updateUrl: false }); return; }
        await showBinder(story.id, story.name, { targetTile: state.filename, updateUrl: false });
      } else {
        await openTile(state.filename, undefined, { updateUrl: false });
      }
      return;
    }
    if (state.type === 'highlight' && state.storyName && state.filename) {
      if (state.storyName !== currentStoryName) {
        const story = cachedStoryList.find(s => s.name === state.storyName);
        if (!story) { showStoryList({ updateUrl: false }); return; }
        await showBinder(story.id, story.name, { targetHighlight: state.filename, updateUrl: false });
      } else {
        await openHighlight(state.filename, undefined, { updateUrl: false });
      }
    }
  });

  // --- Initial load ---
  // Use an async IIFE so showBinder never races with showStoryList.
  // For a deep-link URL we skip showStoryList entirely and go straight to showBinder
  // once loadList() has populated cachedStoryList.  For a plain "/" URL we call
  // showStoryList() immediately (fire-and-forget) so the UI frame appears before the
  // network response, then replaceState after loadList() to seed history.
  (async () => {
    const path = window.location.pathname;
    const tileMatch = path.match(/^\/([^/]+)\/tile\/(.+)$/);
    const hlMatch   = path.match(/^\/([^/]+)\/highlight\/(.+)$/);
    const storyOnly = path.match(/^\/([^/]+)\/?$/);
    const anyMatch  = tileMatch || hlMatch || storyOnly;

    if (!anyMatch) {
      // Plain "/" — show empty frame immediately while list loads.
      showStoryList({ updateUrl: false });
    }

    await loadList();

    if (!anyMatch) {
      history.replaceState({ type: 'story-list' }, '', '/');
      return;
    }

    const storyName = decodeURIComponent(anyMatch[1]);
    const rawFile   = anyMatch[2] ? decodeURIComponent(anyMatch[2]) : null;
    const filename  = rawFile ? (rawFile.endsWith('.md') ? rawFile : rawFile + '.md') : null;
    const story     = cachedStoryList.find(s => s.name === storyName);

    if (!story) {
      await showStoryList({ updateUrl: false });
      history.replaceState({ type: 'story-list' }, '', '/');
      return;
    }

    if (tileMatch) {
      history.replaceState({ type: 'tile', storyName, filename }, '', path);
      await showBinder(story.id, story.name, { targetTile: filename, updateUrl: false });
    } else if (hlMatch) {
      history.replaceState({ type: 'highlight', storyName, filename }, '', path);
      await showBinder(story.id, story.name, { targetHighlight: filename, updateUrl: false });
    } else {
      await showBinder(story.id, story.name);
    }
  })();

  // Expose for debugging
  window._neo = { loadList, openTile, openHighlight, saveCurrent, renderPreview, showBinder, showStoryList };
})();

// --- Resizable Columns ---
(function() {
  const menu = document.getElementById('menu');
  const editorPane = document.getElementById('editor-pane');
  const renderPane = document.getElementById('render-pane');
  const resizeMenu = document.getElementById('resize-menu');
  const resizeEditor = document.getElementById('resize-editor');

  if (!resizeMenu || !resizeEditor) return;

  let activeHandle = null;
  let startX = 0, startY = 0;
  let startMenuWidth = 0, startEditorWidth = 0, startRenderWidth = 0;
  let startMenuHeight = 0, startEditorHeight = 0;

  function isStacked() { return window.innerWidth <= 900; }

  function beginResize(handle, clientX, clientY) {
    activeHandle = handle;
    if (isStacked()) {
      startY = clientY;
      startMenuHeight = menu.getBoundingClientRect().height;
      startEditorHeight = editorPane.getBoundingClientRect().height;
      document.body.style.cursor = 'row-resize';
    } else {
      startX = clientX;
      startMenuWidth = menu.getBoundingClientRect().width;
      startEditorWidth = editorPane.getBoundingClientRect().width;
      startRenderWidth = renderPane.getBoundingClientRect().width;
      document.body.style.cursor = 'col-resize';
    }
    handle.classList.add('active');
    document.body.style.userSelect = 'none';
    document.body.style.webkitUserSelect = 'none';
  }

  function doResize(clientX, clientY) {
    if (!activeHandle) return;
    if (isStacked()) {
      const dy = clientY - startY;
      if (activeHandle === resizeMenu) {
        menu.style.height = Math.max(80, startMenuHeight + dy) + 'px';
      } else if (activeHandle === resizeEditor) {
        editorPane.style.flex = 'none';
        editorPane.style.height = Math.max(80, startEditorHeight + dy) + 'px';
      }
    } else {
      const dx = clientX - startX;
      if (activeHandle === resizeMenu) {
        const newWidth = Math.max(120, Math.min(startMenuWidth + dx, window.innerWidth * 0.4));
        menu.style.width = newWidth + 'px';
      } else if (activeHandle === resizeEditor) {
        const newEditorWidth = startEditorWidth + dx;
        const newRenderWidth = startRenderWidth - dx;
        if (newEditorWidth >= 100 && newRenderWidth >= 100) {
          editorPane.style.flex = 'none';
          renderPane.style.flex = 'none';
          editorPane.style.width = newEditorWidth + 'px';
          renderPane.style.width = newRenderWidth + 'px';
        }
      }
    }
  }

  function endResize() {
    if (!activeHandle) return;
    activeHandle.classList.remove('active');
    activeHandle = null;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    document.body.style.webkitUserSelect = '';
  }

  resizeMenu.addEventListener('mousedown', e => { beginResize(resizeMenu, e.clientX, e.clientY); e.preventDefault(); });
  resizeEditor.addEventListener('mousedown', e => { beginResize(resizeEditor, e.clientX, e.clientY); e.preventDefault(); });
  document.addEventListener('mousemove', e => { if (activeHandle) doResize(e.clientX, e.clientY); });
  document.addEventListener('mouseup', endResize);

  resizeMenu.addEventListener('touchstart', e => { const t = e.touches[0]; beginResize(resizeMenu, t.clientX, t.clientY); e.preventDefault(); }, { passive: false });
  resizeEditor.addEventListener('touchstart', e => { const t = e.touches[0]; beginResize(resizeEditor, t.clientX, t.clientY); e.preventDefault(); }, { passive: false });
  document.addEventListener('touchmove', e => { if (activeHandle) { const t = e.touches[0]; doResize(t.clientX, t.clientY); e.preventDefault(); } }, { passive: false });
  document.addEventListener('touchend', endResize);
  document.addEventListener('touchcancel', endResize);
})();
