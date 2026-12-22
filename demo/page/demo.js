/**
 * Demo page boot + presentation shell.
 *
 * The only things this file does are:
 *   - mount the repository's real client.js into the panel (same slot contract
 *     as DSH's right sidebar), and
 *   - draw the surrounding stage/captions/end card for the demo recording.
 *
 * The readkit panel, reader, lookup card, learning view and illustrated
 * edition iframe are all the real plugin UI. Nothing here sends data anywhere:
 * the page talks only to the local fake-DSH bridge started by record-demo.mjs.
 */
(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search);
  var locale = params.get('locale') === 'en' ? 'en' : 'zh';

  var COPY = {
    zh: {
      eyebrow: 'readkit 演示',
      brandTag: 'DSH 读书库插件',
      offlineChip: '离线演示 · 预生成缓存',
      localeChip: '中文',
      footNote: '演示数据：原创短篇与预生成缓存；不连接真实模型。',
      noWordbook: '离线演示：真实插件界面运行在本地预生成内容上。',
      endTagline: '读一本书，查一个词，学会一门语言。',
      installLabel: '安装',
      endPills: ['DSH 插件 · 本地优先', '阅读 · 查词 · 翻译 · 混读 · 插图本'],
      steps: [
        {
          label: '书架与演示书',
          title: '打开演示书',
          body: '原创短篇《守钟人的黄昏》：英文 6 段、中文译文与插图本已就绪。',
        },
        {
          label: '英文原章',
          title: '英文原章',
          body: '第 1 章《{chapterTitle}》——分段正确，顶部固定「问问 AI」与插图本入口；双击英文词即可查词。',
        },
        {
          label: '阅读外观',
          title: '阅读外观',
          body: '顶栏「外观」切换纸黄、白色、夜间、绿色四套背景，并可调 5 档字号与段落间距；整块面板一起跟随。',
        },
        {
          label: '中文译文',
          title: '中文译文',
          body: '逐段对齐的中文译文；原文、译文、对照三种阅读模式随时切换。',
        },
        {
          label: '双击查词',
          title: '双击 {lookupWord}',
          body: '词卡即时弹出：音标、释义、例句与记忆法，命中预生成缓存。',
        },
        {
          label: '中英混读',
          title: '中英混读',
          body: '等级 {level} · 比例 {ratio}%：在阅读器里切到中混英 / 英混中并生成缓存结果，双向对照保留在同一个面板。',
        },
        {
          label: '原创插图本',
          title: '原创插图本',
          body: '顶部「看插图本」在原面板内打开原创 SVG 版本，不需要离开阅读。',
        },
        {
          label: '开始使用',
          title: '开始使用',
          body: '在 DSH 中安装 readkit，把书库变成可读、可查、可学的阅读空间。',
        },
      ],
    },
    en: {
      eyebrow: 'readkit demo',
      brandTag: 'Reading library for DSH',
      offlineChip: 'Offline demo · pre-generated cache',
      localeChip: 'EN',
      footNote: 'Demo data: an original story and pre-generated caches; no live model calls.',
      noWordbook: 'Offline demo: the real plugin UI runs on local, pre-generated content.',
      endTagline: 'Read a book. Look up a word. Learn a language.',
      installLabel: 'Install',
      endPills: ['DSH plugin · local-first', 'Reading · Lookup · Translation · Mixed reading · Illustration'],
      steps: [
        {
          label: 'Shelf & demo book',
          title: 'Open the demo book',
          body: 'An original short story: six English paragraphs, a ready Chinese translation and an illustrated edition.',
        },
        {
          label: 'English chapter',
          title: 'English chapter',
          body: 'Chapter 1, “{chapterTitle}” — correctly segmented paragraphs, with Ask AI and the illustrated edition fixed at the top. Double-click any English word to look it up.',
        },
        {
          label: 'Reading appearance',
          title: 'Reading appearance',
          body: 'The top-bar Appearance popover switches the whole panel between paper, white, night and green, with five text sizes and five paragraph gaps.',
        },
        {
          label: 'Chinese translation',
          title: 'Chinese translation',
          body: 'A paragraph-aligned translation. Switch between original, translation and parallel views at any time.',
        },
        {
          label: 'Word lookup',
          title: 'Double-click {lookupWord}',
          body: 'The word card appears instantly: phonetic, meaning, example and mnemonic — served from the pre-generated cache.',
        },
        {
          label: 'Mixed reading',
          title: 'Mixed reading',
          body: 'Level {level}, {ratio}%: generate mixed Chinese-English and English-Chinese results from the reader’s mode rail, cached and kept in the same panel.',
        },
        {
          label: 'Illustrated edition',
          title: 'Illustrated edition',
          body: 'View illustrated edition at the top opens the original SVG edition right inside the reader panel.',
        },
        {
          label: 'Try it yourself',
          title: 'Try it yourself',
          body: 'Install readkit in DSH and turn your own library into a place to read, look up and learn.',
        },
      ],
    },
  };

  var copy = COPY[locale];
  var stepLabels = copy.steps.map(function (step) { return step.label; });

  function fill(template, values) {
    return String(template).replace(/\{(\w+)\}/g, function (match, key) {
      return values[key] === undefined ? match : String(values[key]);
    });
  }

  function el(id) { return document.getElementById(id); }

  function setStep(index) {
    var step = copy.steps[index];
    if (!step) return;
    el('step-no').textContent = String(index + 1).padStart(2, '0') + ' / ' + String(copy.steps.length).padStart(2, '0');
    el('caption-title').textContent = step.title;
    el('caption-body').textContent = step.body;
    var rows = el('step-list').children;
    for (var i = 0; i < rows.length; i += 1) {
      rows[i].className = i === index ? 'active' : (i < index ? 'done' : '');
    }
  }

  function showEndCard(show) {
    el('endcard').hidden = !show;
  }

  // Brief click ripple drawn by the demo shell (the browser cursor itself is
  // not part of screenshots). Purely decorative.
  function pulse(x, y) {
    var ring = document.createElement('div');
    ring.className = 'demo-pulse';
    ring.style.left = String(x) + 'px';
    ring.style.top = String(y) + 'px';
    document.body.appendChild(ring);
    window.setTimeout(function () {
      if (ring.parentNode) ring.parentNode.removeChild(ring);
    }, 700);
  }

  function showBootError(error) {
    window.__READKIT_ERROR__ = String((error && error.stack) || error);
    var box = el('boot-error');
    box.hidden = false;
    box.textContent = window.__READKIT_ERROR__;
    if (window.console && console.error) console.error(error);
  }

  // Find a word in the real reader's original-text body, select it, scroll it
  // into view and dispatch the same dblclick event a user would produce.
  function selectWord(rawWord) {
    var word = String(rawWord || '').trim();
    if (!word) return { ok: false, reason: 'empty word' };
    var pre = document.querySelector('[data-readkit-original-text]');
    if (!pre) return { ok: false, reason: 'reader not in original mode' };
    var target = word.toLowerCase();
    var walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
    var node = null;
    var found = null;
    while ((node = walker.nextNode())) {
      var text = node.nodeValue || '';
      var index = text.toLowerCase().indexOf(target);
      if (index >= 0) {
        found = { node: node, index: index };
        break;
      }
    }
    if (!found) return { ok: false, reason: 'word not found in chapter text' };

    var range = document.createRange();
    range.setStart(found.node, found.index);
    range.setEnd(found.node, found.index + word.length);

    // Scroll the closest scrollable ancestor so the word sits mid-panel.
    var rect = range.getBoundingClientRect();
    var scroller = pre.parentElement;
    while (scroller && scroller !== document.body) {
      var style = window.getComputedStyle(scroller);
      if (/(auto|scroll)/.test(style.overflowY) && scroller.scrollHeight > scroller.clientHeight + 4) break;
      scroller = scroller.parentElement;
    }
    if (scroller && scroller !== document.body) {
      // Place the word at a fixed spot inside the panel: below the sticky
      // reader header, above the lookup card (which opens bottom-right and,
      // for long English senses, can be fairly tall).
      var panel = document.getElementById('panel-card');
      var targetY = (panel ? panel.getBoundingClientRect().top : 0) + 150;
      scroller.scrollTop += rect.top - targetY;
      rect = range.getBoundingClientRect();
    }

    var selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    pulse(rect.left + rect.width / 2, rect.top + rect.height / 2);
    pre.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
    return { ok: true, word: word };
  }

  window.__demo = {
    locale: locale,
    setStep: setStep,
    showEndCard: showEndCard,
    selectWord: selectWord,
    pulse: pulse,
  };

  async function boot() {
    document.documentElement.lang = locale === 'en' ? 'en' : 'zh-CN';
    document.title = locale === 'en' ? 'readkit demo' : 'readkit 演示';
    el('brand-tag').textContent = copy.brandTag;
    el('offline-chip').textContent = copy.offlineChip;
    el('locale-chip').textContent = copy.localeChip;
    el('eyebrow-label').textContent = copy.eyebrow;
    el('foot-note').textContent = copy.footNote;
    el('end-tagline').textContent = copy.endTagline;
    el('install-label').textContent = copy.installLabel;
    el('end-pill-a').textContent = copy.endPills[0];
    el('end-pill-b').textContent = copy.endPills[1];

    var list = el('step-list');
    stepLabels.forEach(function (label, index) {
      var li = document.createElement('li');
      var num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(index + 1).padStart(2, '0');
      var text = document.createElement('span');
      text.textContent = label;
      li.appendChild(num);
      li.appendChild(text);
      list.appendChild(li);
    });

    var demo = {};
    try {
      demo = await fetch('/demo.json').then(function (response) { return response.json(); });
    } catch (error) {
      demo = {};
    }
    var values = {
      chapterTitle: demo.chapterTitle || 'Dusk at the Clock Tower',
      lookupWord: demo.lookupWord || 'pendulum',
      level: demo.level || 'B1',
      ratio: demo.ratio === undefined ? 12 : demo.ratio,
    };
    copy.steps.forEach(function (step, index) {
      step.title = fill(step.title, values);
      step.body = fill(step.body, values);
      if (index === 0) setStep(0);
    });
    // Refresh the visible caption after placeholder expansion.
    setStep(0);

    var mod = window.__READKIT_MODULE__;
    if (!mod || typeof mod.factory !== 'function') {
      throw new Error('client.js did not call window.__ModuleLoader__.load({ factory })');
    }
    var plugin = mod.factory(function (name) {
      if (!Object.prototype.hasOwnProperty.call(window.__MODULES__, name)) {
        throw new Error('demo page has no module: ' + name);
      }
      return window.__MODULES__[name];
    });

    var captured = {};
    var dictionaries = null;
    var ctx = {
      effect: function (fn) {
        var dispose = fn();
        return typeof dispose === 'function' ? dispose : function () {};
      },
      locale: {
        register: function (_ns, dict) {
          dictionaries = dict;
          return function () {};
        },
        getLocale: function () {
          return { active: locale };
        },
        bind: function (_ns) {
          return function (key) {
            var table = dictionaries || {};
            var dict = table[locale] || table.zh || table;
            return dict && typeof dict[key] === 'string' ? dict[key] : key;
          };
        },
      },
      slots: {
        inject: function (_name, callback) {
          callback();
        },
        register: function (options, component) {
          captured[options && options.name] = { options: options, component: component };
          return function () {};
        },
      },
      sidebarRightTabs: {
        register: function () {
          return function () {};
        },
      },
      sidebarRight: { openTab: function () {} },
      sessions: {
        create: function () {
          return Promise.reject(new Error('demo: AI sessions are not available'));
        },
        using: function () {
          return Promise.reject(new Error('demo: AI sessions are not available'));
        },
        scope: function () {
          return { get: function () { return null; } };
        },
      },
      uiWorkspace: { openSession: function () {} },
    };

    if (typeof plugin.apply !== 'function') {
      throw new Error('client.js factory result has no apply(ctx)');
    }
    plugin.apply(ctx);

    var entry = captured['sidebar.right.pane.tab'];
    if (!entry || typeof entry.component !== 'function') {
      throw new Error('client.js did not register the sidebar.right.pane.tab slot');
    }
    var root = ReactDOM.createRoot(el('pane'));
    root.render(React.createElement(entry.component, {
      sessionId: 'demo-session',
      useWorkspaces: function () { return 'demo-workspace'; },
    }));

    if (document.fonts && document.fonts.ready) {
      try { await document.fonts.ready; } catch (error) { /* fonts are optional */ }
    }
    window.__DEMO_READY__ = true;
  }

  window.__DEMO_READY__ = false;
  window.__READKIT_ERROR__ = null;

  boot().catch(function (error) {
    showBootError(error);
  });
})();
