// ------------------------------------------------------------ 视觉系统（scoped .rk-*）
// 阅读面与整个面板共用同一套主题变量：默认纸黄，另有白色、夜间、绿色；DSH 外壳也由
// 主题里覆盖的 --dsw-alias-* 驱动。全部内联，无外部资源。
const CSS_TEXT = `
.rk-root{
  --rk-accent:#8a2e2a;
  --rk-accent-soft:rgba(138,46,42,.10);
  --rk-accent-line:rgba(138,46,42,.38);
  --rk-paper:#f4ecda;
  --rk-paper-2:#fbf6ea;
  --rk-paper-ink:#1f261f;
  --rk-paper-ink-2:#4a4b3f;
  --rk-paper-ink-3:#6a5d49;
  --rk-rule:#c8b58e;
  --rk-rule-soft:rgba(120,94,52,.22);
  --rk-gold:#a9853f;
  --rk-navy:#22384d;
  --rk-mark-bg:rgba(169,133,63,.16);
  --rk-hit-bg:rgba(226,170,60,.38);
  --rk-selection:rgba(169,133,63,.32);
  --rk-paper-fade:rgba(255,255,255,.35);
  --rk-overlay:rgba(38,28,16,.34);
  --dsw-alias-bg-base:#f1e6d1;
  --dsw-alias-label-primary:#2a2418;
  --dsw-alias-label-secondary:#4d4332;
  --dsw-alias-label-tertiary:#6a5d49;
  --dsw-alias-border-l1:rgba(96,76,44,.16);
  --dsw-alias-border-l2:rgba(96,76,44,.26);
  --dsw-alias-border-l3:rgba(96,76,44,.34);
  --dsw-alias-interactive-bg-hover:rgba(96,76,44,.09);
  --dsw-alias-interactive-bg-active:rgba(96,76,44,.15);
  --dsw-alias-interactive-bg-hover-danger:rgba(180,50,40,.08);
  --dsw-alias-state-error-primary:#9d2a22;
  --dsw-alias-state-warn-label:#8d5a17;
  --dsw-alias-state-warn-bg:rgba(169,133,63,.16);
  --rk-serif:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",Georgia,"Times New Roman",serif;
  --rk-sans:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif;
  position:relative;
  display:flex;flex-direction:column;
  height:100%;min-height:0;min-width:0;max-width:100%;overflow:hidden;
  container-type:inline-size;container-name:rk;
  color:var(--dsw-alias-label-primary,#1a1a1a);
  background:var(--dsw-alias-bg-base,#fff);
  color-scheme:light;
  font-family:var(--rk-sans);
  font-size:var(--dsh-content-font-size-secondary,13px);line-height:1.55;
  -webkit-font-smoothing:antialiased;
}
.rk-root[data-readkit-theme="white"]{
  --rk-paper:#ffffff;
  --rk-paper-2:#f7f7f4;
  --rk-paper-ink:#1c1c1c;
  --rk-paper-ink-2:#4a4a4a;
  --rk-paper-ink-3:#6b6b6b;
  --rk-rule:#d4d4d0;
  --rk-rule-soft:rgba(0,0,0,.10);
  --rk-gold:#9b7a3e;
  --rk-navy:#22384d;
  --rk-mark-bg:rgba(155,122,62,.14);
  --rk-hit-bg:rgba(226,170,60,.32);
  --rk-selection:rgba(155,122,62,.24);
  --rk-paper-fade:rgba(255,255,255,.35);
  --rk-overlay:rgba(15,15,15,.34);
  --dsw-alias-bg-base:#ffffff;
  --dsw-alias-label-primary:#1c1c1c;
  --dsw-alias-label-secondary:#4a4a4a;
  --dsw-alias-label-tertiary:#6b6b6b;
  --dsw-alias-border-l1:rgba(0,0,0,.08);
  --dsw-alias-border-l2:rgba(0,0,0,.14);
  --dsw-alias-border-l3:rgba(0,0,0,.22);
  --dsw-alias-interactive-bg-hover:rgba(0,0,0,.06);
  --dsw-alias-interactive-bg-active:rgba(0,0,0,.10);
  --dsw-alias-interactive-bg-hover-danger:rgba(236,19,19,.06);
  --dsw-alias-state-error-primary:#c62f26;
  --dsw-alias-state-warn-label:#a86212;
  --dsw-alias-state-warn-bg:rgba(226,170,60,.16);
}
.rk-root[data-readkit-theme="green"]{
  --rk-accent:#2f5f46;
  --rk-accent-soft:rgba(47,95,70,.12);
  --rk-accent-line:rgba(47,95,70,.40);
  --rk-paper:#d9ead6;
  --rk-paper-2:#e6f1e3;
  --rk-paper-ink:#1d3126;
  --rk-paper-ink-2:#3b5444;
  --rk-paper-ink-3:#4b6353;
  --rk-rule:#9cba9f;
  --rk-rule-soft:rgba(45,90,65,.18);
  --rk-gold:#7b7a3c;
  --rk-navy:#29495a;
  --rk-mark-bg:rgba(123,122,60,.18);
  --rk-hit-bg:rgba(204,160,70,.32);
  --rk-selection:rgba(123,122,60,.28);
  --rk-paper-fade:rgba(255,255,255,.18);
  --rk-overlay:rgba(20,40,25,.38);
  --dsw-alias-bg-base:#d6e7d3;
  --dsw-alias-label-primary:#1a2f23;
  --dsw-alias-label-secondary:#334b3c;
  --dsw-alias-label-tertiary:#4b6353;
  --dsw-alias-border-l1:rgba(35,74,50,.14);
  --dsw-alias-border-l2:rgba(35,74,50,.24);
  --dsw-alias-border-l3:rgba(35,74,50,.34);
  --dsw-alias-interactive-bg-hover:rgba(35,74,50,.08);
  --dsw-alias-interactive-bg-active:rgba(35,74,50,.14);
  --dsw-alias-interactive-bg-hover-danger:rgba(160,40,30,.08);
  --dsw-alias-state-error-primary:#9f2d24;
  --dsw-alias-state-warn-label:#7e5316;
  --dsw-alias-state-warn-bg:rgba(190,150,70,.16);
}
.rk-root[data-readkit-theme="night"]{
  --rk-accent:#d79a90;
  --rk-accent-soft:rgba(215,154,144,.12);
  --rk-accent-line:rgba(215,154,144,.42);
  --rk-paper:#1d1b17;
  --rk-paper-2:#221f1a;
  --rk-paper-ink:#e9e0cd;
  --rk-paper-ink-2:#c9bfa9;
  --rk-paper-ink-3:#9e9481;
  --rk-rule:#544a3a;
  --rk-rule-soft:rgba(200,181,142,.18);
  --rk-gold:#c5a46b;
  --rk-navy:#9ab2c8;
  --rk-mark-bg:rgba(197,164,107,.16);
  --rk-hit-bg:rgba(201,160,86,.32);
  --rk-selection:rgba(197,164,107,.30);
  --rk-paper-fade:rgba(255,255,255,.035);
  --rk-overlay:rgba(0,0,0,.55);
  --dsw-alias-bg-base:#1a1713;
  --dsw-alias-label-primary:#e9e0cd;
  --dsw-alias-label-secondary:#c9bfa9;
  --dsw-alias-label-tertiary:#9e9481;
  --dsw-alias-border-l1:rgba(233,224,205,.12);
  --dsw-alias-border-l2:rgba(233,224,205,.20);
  --dsw-alias-border-l3:rgba(233,224,205,.30);
  --dsw-alias-interactive-bg-hover:rgba(255,255,255,.07);
  --dsw-alias-interactive-bg-active:rgba(255,255,255,.12);
  --dsw-alias-interactive-bg-hover-danger:rgba(235,105,95,.12);
  --dsw-alias-state-error-primary:#ef9a90;
  --dsw-alias-state-warn-label:#d6b27c;
  --dsw-alias-state-warn-bg:rgba(197,164,107,.14);
  color-scheme:dark;
}
.rk-root[data-readkit-theme="night"] .rk-btn-primary,
.rk-root[data-readkit-theme="night"] .rk-btn-primary:hover:not(:disabled){color:#1b1713}
.rk-root *,.rk-root *::before,.rk-root *::after{box-sizing:border-box}
.rk-root :where(button,input,select,textarea){font:inherit;color:inherit}
.rk-root :where(button){cursor:pointer;background:none;border:0;padding:0;margin:0}
.rk-root :where(button):disabled{cursor:not-allowed}
.rk-root :where(a){color:inherit}
.rk-root :focus-visible{outline:2px solid var(--rk-accent);outline-offset:2px}
.rk-root [hidden]{display:none !important}
.rk-icon{display:inline-block;flex:0 0 auto;vertical-align:middle}
.rk-view{flex:1 1 auto;min-height:0;min-width:0;display:flex;flex-direction:column}
.rk-scroll{flex:1 1 auto;min-height:0;min-width:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3,rgba(0,0,0,.16)) transparent}
.rk-scroll::-webkit-scrollbar,.rk-ask-messages::-webkit-scrollbar,.rk-lookup::-webkit-scrollbar{width:8px;height:8px}
.rk-scroll::-webkit-scrollbar-thumb,.rk-ask-messages::-webkit-scrollbar-thumb,.rk-lookup::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l3,rgba(0,0,0,.16));border-radius:4px}
.rk-scroll::-webkit-scrollbar-track,.rk-ask-messages::-webkit-scrollbar-track,.rk-lookup::-webkit-scrollbar-track{background:transparent}
.rk-paper{background-color:var(--rk-paper);color:var(--rk-paper-ink);background-image:linear-gradient(180deg,var(--rk-paper-fade) 0,rgba(255,255,255,0) 260px)}
.rk-paper ::selection,.rk-paper::selection{background:var(--rk-selection)}
.rk-paper .rk-scroll{scrollbar-color:var(--rk-rule) transparent}
.rk-paper .rk-scroll::-webkit-scrollbar-thumb{background:var(--rk-rule)}

.rk-bar{position:relative;display:flex;align-items:center;gap:6px;min-height:38px;padding:5px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));background:var(--dsw-alias-bg-base,#fff);flex:0 0 auto;min-width:0}
.rk-bar-wrap{flex-wrap:wrap;row-gap:4px}
.rk-bar-context{flex:1 1 auto;min-width:0;display:flex;align-items:baseline;gap:8px;overflow:hidden;padding:0 2px}
.rk-bar-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-bar-meta{flex:0 0 auto;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:11.5px;white-space:nowrap;font-variant-numeric:tabular-nums}
.rk-shelf-title{font-family:var(--rk-serif);font-size:17px;font-weight:700;letter-spacing:.04em;color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-bar-actions{display:flex;align-items:center;gap:4px;flex:0 0 auto;flex-wrap:wrap;justify-content:flex-end}

.rk-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;flex:0 0 auto;min-width:0;padding:4px 8px;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,#555);font-family:var(--rk-sans);font-size:12px;line-height:1.35;white-space:nowrap;cursor:pointer;text-decoration:none}
.rk-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-btn:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active,rgba(0,0,0,.1))}
.rk-btn:disabled{opacity:.42}
.rk-btn-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rk-btn-outline{border-color:var(--dsw-alias-border-l2,rgba(0,0,0,.12))}
.rk-btn-accent{color:var(--rk-accent);border-color:var(--rk-accent-line)}
.rk-btn-accent:hover:not(:disabled){background:var(--rk-accent-soft);color:var(--rk-accent)}
.rk-btn-primary{background:var(--rk-accent);border-color:var(--rk-accent);color:#fff}
.rk-btn-primary:hover:not(:disabled){background:var(--rk-accent);color:#fff;filter:brightness(1.07)}
.rk-btn.rk-btn-danger-ghost{color:var(--dsw-alias-state-error-primary,#d33)}
.rk-btn.rk-btn-danger-ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger,rgba(236,19,19,.06));color:var(--dsw-alias-state-error-primary,#d33)}
.rk-iconbtn{padding:4px;min-width:26px;min-height:26px}
.rk-back .rk-btn-label{max-width:7em}
.rk-paper .rk-btn{color:var(--rk-paper-ink-2)}
.rk-paper .rk-btn:hover:not(:disabled){background:var(--rk-rule-soft);color:var(--rk-paper-ink)}
.rk-paper .rk-btn-accent{color:var(--rk-accent)}
.rk-paper .rk-btn-accent:hover:not(:disabled){background:var(--rk-accent-soft);color:var(--rk-accent)}
.rk-paper .rk-btn-outline{border-color:var(--rk-rule-soft)}
.rk-paper .rk-btn:disabled{opacity:.45}

.rk-theme-wrap{flex:0 0 auto;display:flex;align-items:center}
.rk-theme-pop{position:absolute;right:8px;top:calc(100% + 4px);z-index:30;width:min(248px,calc(100% - 16px));display:flex;flex-direction:column;gap:10px;padding:10px 12px 12px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:10px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1a1a1a);box-shadow:0 10px 28px rgba(0,0,0,.20);text-align:left}
.rk-theme-section{display:flex;flex-direction:column;gap:6px;min-width:0}
.rk-theme-title{font-size:11px;letter-spacing:.06em;color:var(--dsw-alias-label-tertiary,#8a8a8a)}
.rk-theme-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.rk-theme-option{display:flex;align-items:center;gap:6px;min-width:0;padding:5px 7px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,#555);font-size:12px;line-height:1.3;text-align:left}
.rk-theme-option:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-theme-option[aria-checked="true"]{border-color:var(--rk-accent);background:var(--rk-accent-soft);color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-theme-dot{flex:0 0 auto;width:13px;height:13px;border-radius:50%;border:1px solid rgba(0,0,0,.18);box-shadow:inset 0 0 0 1px rgba(255,255,255,.25)}
.rk-theme-dot-paper{background:#f4ecda}
.rk-theme-dot-white{background:#ffffff}
.rk-theme-dot-night{background:#1d1b17}
.rk-theme-dot-green{background:#d9ead6}
.rk-theme-option .rk-theme-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rk-step-row{display:flex;align-items:center;gap:6px}
.rk-step-btn{display:inline-flex;align-items:center;justify-content:center;width:27px;height:27px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:7px;color:var(--dsw-alias-label-secondary,#555)}
.rk-step-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-step-btn:disabled{opacity:.38}
.rk-step-value{flex:1 1 auto;text-align:center;font-size:12px;color:var(--dsw-alias-label-primary,#1a1a1a);font-variant-numeric:tabular-nums}

.rk-input,.rk-textarea{width:100%;min-width:0;padding:5px 9px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:8px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1a1a1a);font-family:var(--rk-sans);font-size:12.5px;line-height:1.5}
.rk-input::placeholder,.rk-textarea::placeholder{color:var(--dsw-alias-label-tertiary,#8a8a8a)}
.rk-input:focus,.rk-textarea:focus{border-color:var(--rk-accent-line);box-shadow:0 0 0 2px var(--rk-accent-soft);outline:none}
.rk-textarea{resize:vertical;min-height:54px;max-height:160px}

.rk-ui-page{width:100%;max-width:720px;margin:0 auto;padding:14px 14px 28px;min-width:0}
.rk-status{padding:6px 0 2px;color:var(--dsw-alias-label-secondary,#555);font-size:12px;line-height:1.55;overflow-wrap:anywhere}
.rk-note{padding:12px 2px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:12.5px;line-height:1.7}
.rk-error{padding:8px 10px;margin:6px 0;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover-danger,rgba(236,19,19,.06));color:var(--dsw-alias-state-error-primary,#d33);font-size:12px;line-height:1.55;overflow-wrap:anywhere}
.rk-warning{padding:6px 0;color:var(--dsw-alias-state-warn-label,#c7771e);font-size:12px;line-height:1.6;overflow-wrap:anywhere}
.rk-messages{flex:0 0 auto;padding:0 10px}
.rk-empty{padding:22px 4px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:13px;line-height:1.7}
.rk-section-head{display:flex;align-items:baseline;gap:8px;padding:12px 2px 4px}
.rk-section-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#555)}
.rk-section-meta{color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:11.5px;font-variant-numeric:tabular-nums}

.rk-search-row{display:flex;align-items:center;gap:6px;padding:2px 0 10px;min-width:0}
.rk-search-wrap{position:relative;flex:1 1 auto;min-width:0}
.rk-search-icon{position:absolute;left:8px;top:50%;transform:translateY(-50%);display:flex;color:var(--dsw-alias-label-tertiary,#8a8a8a);pointer-events:none}
.rk-search-input{padding-left:28px}

.rk-resume{display:flex;flex-direction:column;align-items:stretch;width:100%;gap:6px;text-align:left;padding:14px 16px;margin:0 0 16px;border-radius:10px;border:1px solid color-mix(in srgb,var(--rk-accent) 25%,transparent);background:color-mix(in srgb,var(--rk-accent) 6%,transparent);color:inherit}
.rk-resume:hover{background:color-mix(in srgb,var(--rk-accent) 10%,transparent)}
.rk-resume .rk-book-title{font-size:18px;color:inherit;flex:auto}
.rk-resume-label{display:flex;justify-content:space-between;font-size:12px;font-weight:600;color:var(--rk-accent)}
.rk-resume-sub{font-size:12px;line-height:1.5;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rk-scan-card{border:1px solid var(--rk-accent-line);border-radius:10px;padding:10px 12px;margin-bottom:12px;background:var(--rk-accent-soft)}
.rk-scan-card .rk-book-main{width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0}
.rk-scan-card .rk-book-meta{flex:none;color:var(--rk-accent)}
.rk-scan-info{padding:7px 12px;font-size:12px;line-height:1.6;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.rk-scan-card .rk-scan-info{padding:6px 0 0}
.rk-scan-line,.rk-scan-nav{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px}
.rk-scan-info .rk-book-progress{margin-top:5px;height:3px}
.rk-scan-page.rk-scroll{overflow:auto;padding:8px;background:var(--rk-accent-soft)}
.rk-scan-page img{box-shadow:0 1px 5px #0002}
.rk-scan-nav{border-top:1px solid var(--rk-rule);border-bottom:0;font-size:12px}
.rk-scan-nav input{width:60px;font:inherit;color:inherit;background:transparent;border:1px solid var(--rk-accent-line);border-radius:5px;padding:4px}
[data-readkit-scan-reader] .rk-btn[aria-pressed=true]{background:var(--rk-accent-soft);color:var(--rk-accent)}
.rk-resume .rk-book-progress{height:3px;margin-top:4px}
.rk-book-stats{display:flex;gap:4px 12px;flex-wrap:wrap}
.rk-book-list{margin-top:2px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}
.rk-book-row{display:flex;align-items:flex-start;gap:4px;padding:10px 0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}
.rk-book-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:6px;align-items:stretch;text-align:left;padding:2px 5px;border-radius:7px}
.rk-book-main:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rk-book-line{display:flex;align-items:baseline;gap:8px;min-width:0}
.rk-book-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--rk-serif);font-size:15px;font-weight:600;color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-book-meta{flex:0 0 auto;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:11.5px;white-space:nowrap}
.rk-book-progress{display:block;height:2px;border-radius:2px;background:var(--dsw-alias-border-l1,rgba(0,0,0,.06));overflow:hidden}
.rk-progress-fill{display:block;height:100%;border-radius:2px;background:var(--rk-accent)}

.rk-row{display:flex;align-items:flex-start;gap:9px;width:100%;padding:8px 6px;border:0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));background:none;text-align:left}
.rk-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rk-row-current{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rk-row-no{flex:0 0 auto;min-width:22px;padding-top:2px;font-size:11px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-variant-numeric:tabular-nums;text-align:right}
.rk-row-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}
.rk-row-title{font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,#1a1a1a);overflow-wrap:anywhere}
.rk-row-sub{font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-tertiary,#8a8a8a);overflow-wrap:anywhere}
.rk-row-flags{flex:0 0 auto;display:flex;align-items:center;gap:4px;color:var(--dsw-alias-label-tertiary,#8a8a8a);padding-top:2px}
.rk-chapter-mark{flex:0 0 auto;display:flex;align-items:center;justify-content:center;width:16px;height:16px;margin-top:2px;color:var(--dsw-alias-label-tertiary,#8a8a8a)}
.rk-chapter-mark-read{color:var(--rk-accent)}
.rk-chapter-sub{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px}
.rk-bookmarks{border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));padding-bottom:4px;margin-bottom:4px}
.rk-result{display:block;width:100%;padding:8px 6px;border:0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));background:none;text-align:left}
.rk-result:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rk-result-head{display:flex;align-items:baseline;gap:8px;min-width:0}
.rk-result-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-result-context{margin-top:2px;color:var(--dsw-alias-label-secondary,#555);font-size:12px;line-height:1.55;overflow-wrap:anywhere}
.rk-result mark{background:var(--dsw-alias-state-warn-bg,rgba(255,208,0,.35));color:inherit;border-radius:2px;padding:0 1px}

.rk-reader{position:relative}
.rk-rail{display:flex;flex-wrap:wrap;align-items:stretch;gap:0 8px;padding:0 8px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));background:var(--dsw-alias-bg-base,#fff);flex:0 0 auto;min-width:0}
.rk-rail::-webkit-scrollbar{display:none}
.rk-mode-group{display:flex;align-items:stretch;flex:0 0 auto}
.rk-mode-group+.rk-mode-group{box-shadow:-1px 0 var(--dsw-alias-border-l1,rgba(0,0,0,.12))}
@container rk (max-width:560px){
  .rk-mode-group{flex:1 0 auto;justify-content:space-evenly}
  .rk-mode-group+.rk-mode-group{box-shadow:none}
}
.rk-mode{flex:0 0 auto;display:inline-flex;align-items:center;gap:4px;padding:7px 8px 5px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary,#555);font-family:var(--rk-sans);font-size:12px;line-height:1.3;white-space:nowrap;cursor:pointer}
.rk-mode:hover:not(:disabled){color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-mode[aria-pressed="true"]{color:var(--rk-accent);border-bottom-color:var(--rk-accent);font-weight:600}
.rk-mode:disabled{opacity:.4}

.rk-page{width:100%;max-width:800px;margin:0 auto;padding:30px 18px 44px;padding:clamp(24px,4.2cqw,46px) clamp(16px,4.4cqw,46px) 44px;min-width:0}
.rk-opener{padding:0 0 14px;margin:0 0 20px;border-bottom:1px solid var(--rk-rule-soft)}
.rk-opener-meta{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;margin-bottom:8px;font-family:var(--rk-sans);font-size:11.5px;line-height:1.6;color:var(--rk-paper-ink-3);letter-spacing:.02em}
.rk-chapter-no{color:var(--rk-accent);font-weight:600;letter-spacing:.08em}
.rk-opener-title{margin:0;font-family:var(--rk-serif);font-size:27px;font-size:clamp(23px,3.4cqw + 10px,32px);line-height:1.35;font-weight:700;letter-spacing:.03em;color:var(--rk-paper-ink);overflow-wrap:break-word;text-wrap:balance}
.rk-prose{font-family:var(--rk-serif);font-size:calc(var(--rk-prose-base,18px) * var(--rk-font-scale,1));line-height:1.95;letter-spacing:.012em;color:var(--rk-paper-ink);min-width:0;overflow-wrap:break-word}
.rk-prose p{margin:0 0 var(--rk-para-gap,1.05em);text-align:justify;text-justify:inter-ideograph;overflow-wrap:break-word}
.rk-prose p:last-child{margin-bottom:0}
.rk-prose .rk-section-heading{margin:1.35em 0 .5em;font:700 1.16em/1.45 var(--rk-serif);text-align:start;text-wrap:balance;overflow-wrap:anywhere}
.rk-prose .rk-section-heading:not(p ~ .rk-section-heading){margin-top:0}
.rk-prose mark,[data-readkit-hit]{background:var(--rk-hit-bg);color:inherit;border-radius:2px;padding:0 1px}
.rk-zh-only{min-width:0}
.rk-zh-title{margin:0 0 .6em;font-size:1.18em;line-height:1.4;font-weight:700;letter-spacing:.03em;text-align:left;font-family:var(--rk-serif);color:var(--rk-paper-ink)}
.rk-parallel{display:flex;flex-direction:column;min-width:0}
.rk-pair{display:grid;grid-template-columns:minmax(0,1fr);gap:.5em;padding:1.2em 0;border-bottom:1px solid var(--rk-rule-soft);min-width:0}
.rk-pair:first-child{padding-top:0}
.rk-pair:last-child{border-bottom:0;padding-bottom:0}
.rk-pair-col{min-width:0;white-space:pre-wrap;overflow-wrap:break-word}
.rk-pair-zh{color:var(--rk-paper-ink-2)}

.rk-study{min-width:0}
.rk-study-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;margin-bottom:10px}
.rk-study-title{font-family:var(--rk-sans);font-size:12px;font-weight:600;color:var(--rk-paper-ink-2);letter-spacing:.04em}
.rk-study-tools{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;padding-bottom:12px;margin-bottom:14px;border-bottom:1px solid var(--rk-rule-soft);font-family:var(--rk-sans);font-size:12px;color:var(--rk-paper-ink-2)}
.rk-field{display:inline-flex;align-items:center;gap:5px;min-width:0}
.rk-field-label{font-size:11.5px;color:var(--rk-paper-ink-3)}
.rk-select,.rk-num{border:1px solid var(--rk-rule-soft);border-radius:6px;background:transparent;color:var(--rk-paper-ink);font-family:var(--rk-sans);font-size:12px;line-height:1.4;padding:2px 5px;min-width:0}
.rk-num{width:56px}
.rk-range{width:84px;margin:0;accent-color:var(--rk-accent);vertical-align:middle}
.rk-select:disabled,.rk-num:disabled,.rk-range:disabled{opacity:.5}
.rk-study-hint{font-family:var(--rk-sans);font-size:11.5px;line-height:1.65;color:var(--rk-paper-ink-3);margin:0 0 10px}
.rk-study-meta{font-family:var(--rk-sans);font-size:11.5px;line-height:1.6;color:var(--rk-paper-ink-3);margin:0 0 12px;overflow-wrap:anywhere}
.rk-study-meta strong{color:var(--rk-paper-ink-2);font-weight:600}
.rk-study-body{min-width:0}
.rk-mark{display:inline;margin:0;padding:0 1px;border:0;border-bottom:1px dashed var(--rk-accent-line);border-radius:2px;background:var(--rk-mark-bg);color:var(--rk-paper-ink);font:inherit;line-height:inherit;letter-spacing:inherit;text-align:left;cursor:pointer;box-decoration-break:clone;-webkit-box-decoration-break:clone;overflow-wrap:break-word}
.rk-mark:hover{background:var(--rk-accent-soft);color:var(--rk-paper-ink)}

.rk-paper-note{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;margin:0 0 14px;padding:8px 0;border-top:1px solid var(--rk-rule-soft);border-bottom:1px solid var(--rk-rule-soft);font-family:var(--rk-sans);font-size:12px;line-height:1.6;color:var(--rk-paper-ink-2);overflow-wrap:anywhere}
.rk-paper-note-warn{color:var(--rk-accent)}
.rk-cta{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;padding:10px 0;margin:0 0 16px;border-top:1px solid var(--rk-rule-soft);border-bottom:1px solid var(--rk-rule-soft)}
.rk-cta-text{flex:1 1 180px;min-width:0;font-family:var(--rk-sans);font-size:12px;line-height:1.65;color:var(--rk-paper-ink-2);overflow-wrap:anywhere}

.rk-endnav{display:flex;flex-direction:column;align-items:center;gap:10px;margin-top:30px;padding:20px 0 4px;border-top:1px solid var(--rk-rule-soft);font-family:var(--rk-sans)}
.rk-end-label{font-size:11.5px;letter-spacing:.18em;color:var(--rk-paper-ink-3);padding-left:.18em}
.rk-end-buttons{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center}
.rk-end-pos{font-size:11.5px;color:var(--rk-paper-ink-3);font-variant-numeric:tabular-nums}
.rk-reader-empty{padding:36px 2px;text-align:center;font-family:var(--rk-sans);font-size:12.5px;color:var(--rk-paper-ink-3)}

.rk-job{flex:0 0 auto;padding:7px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));background:var(--dsw-alias-bg-base,#fff);font-size:12px}
.rk-job-head{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px}
.rk-job-title{font-weight:600;color:var(--dsw-alias-label-secondary,#555)}
.rk-job-status{flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-secondary,#555);overflow-wrap:anywhere}
.rk-job-actions{display:flex;align-items:center;gap:2px;flex:0 0 auto}
.rk-job-bar{height:2px;margin-top:6px;border-radius:2px;background:var(--dsw-alias-border-l1,rgba(0,0,0,.06));overflow:hidden}
.rk-job-fill{height:100%;border-radius:2px;background:var(--rk-accent);transition:width .2s ease}
.rk-job-error{margin-top:5px;color:var(--dsw-alias-state-error-primary,#d33);line-height:1.55;overflow-wrap:anywhere}

.rk-actions{display:flex;align-items:center;flex-wrap:wrap;gap:4px 6px;padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));background:var(--dsw-alias-bg-base,#fff);flex:0 0 auto}
.rk-actions .rk-btn{font-size:12px;padding:5px 9px}
.rk-actions-spacer{flex:1 1 auto}
.rk-root[data-readkit-immersive-state="on"] .rk-nonimmersive{display:none !important}
.rk-root[data-readkit-immersive-state="on"] .rk-page{padding-top:38px}

.rk-lookup{position:absolute;right:10px;bottom:10px;z-index:20;width:min(340px,calc(100% - 20px));max-height:60%;overflow-y:auto;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:10px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1a1a1a);box-shadow:0 8px 24px rgba(0,0,0,.16);font-size:12.5px;line-height:1.55;overflow-wrap:anywhere;scrollbar-width:thin}
.rk-root[data-readkit-immersive-state="on"] .rk-lookup{bottom:10px}
.rk-lookup-head{display:flex;align-items:flex-start;gap:8px}
.rk-lookup-word{flex:1 1 auto;min-width:0;font-family:var(--rk-serif);font-size:17px;font-weight:700;line-height:1.3;overflow-wrap:anywhere}
.rk-lookup-close{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:6px;color:var(--dsw-alias-label-tertiary,#8a8a8a)}
.rk-lookup-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rk-lookup-row{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 8px;margin-top:2px;color:var(--dsw-alias-label-secondary,#555);font-size:12px}
.rk-lookup-label{margin-top:8px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:11px;letter-spacing:.04em}
.rk-lookup-meaning{margin-top:4px;font-weight:500;font-size:13px}
.rk-lookup-example{margin-top:2px;color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-lookup-example-zh{margin-top:1px;color:var(--dsw-alias-label-secondary,#555)}
.rk-lookup-mnemonic{margin-top:4px;color:var(--dsw-alias-label-secondary,#555)}
.rk-lookup-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:10px}
.rk-lookup-loading{margin-top:6px;color:var(--dsw-alias-label-tertiary,#8a8a8a)}

.rk-ask-overlay{position:absolute;inset:0;z-index:40;display:flex;align-items:flex-end;justify-content:center;background:var(--rk-overlay,rgba(15,15,15,.34));min-width:0}
.rk-ask-sheet{display:flex;flex-direction:column;width:min(100%,720px);max-height:86%;min-height:0;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1a1a1a);border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-bottom:0;border-radius:14px 14px 0 0;box-shadow:0 -12px 32px rgba(0,0,0,.20);animation:rk-sheet-in .18s cubic-bezier(.2,.7,.2,1);overflow:hidden}
.rk-retell{overflow:auto;overscroll-behavior:contain;padding:16px;line-height:1.65;font-size:14px;overflow-wrap:anywhere;color:var(--rk-paper-ink);background:var(--rk-paper)}
.rk-retell .rk-textarea{margin:8px 0;display:block;font-size:14px;line-height:1.6;caret-color:var(--rk-accent)}
.rk-retell-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
.rk-retell small{color:var(--rk-paper-ink-2);font-size:12px}
.rk-retell section{margin-top:16px;padding-top:12px;border-top:1px solid var(--rk-accent-line)}
.rk-retell p,.rk-retell blockquote{margin:6px 0;white-space:pre-wrap}
.rk-retell blockquote{background:var(--rk-paper-2);padding:8px 12px;font-family:var(--rk-serif)}
.rk-retell summary{cursor:pointer;padding:5px 0;color:var(--rk-accent);font-size:13px}
.rk-retell summary:hover{text-decoration:underline}
.rk-retell summary:focus-visible{outline:2px solid var(--rk-accent)}
@keyframes rk-sheet-in{from{transform:translateY(16px);opacity:.6}to{transform:none;opacity:1}}
.rk-ask-head{display:flex;align-items:flex-start;gap:8px;padding:10px 12px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));flex:0 0 auto}
.rk-ask-heading{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px}
.rk-ask-title{font-size:13px;font-weight:600}
.rk-ask-scope{font-size:11px;color:var(--dsw-alias-label-tertiary,#8a8a8a)}
.rk-ask-messages{flex:1 1 auto;min-height:80px;overflow-y:auto;padding:8px 12px 4px;display:flex;flex-direction:column;gap:6px;overscroll-behavior:contain;scrollbar-width:thin}
.rk-ask-empty{padding:14px 2px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:12px}
.rk-ask-msg{max-width:94%;padding:6px 9px;border-radius:10px;font-size:12.5px;line-height:1.65}
.rk-ask-msg-user{align-self:flex-end;background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-ask-msg-assistant{align-self:flex-start;background:transparent;color:var(--dsw-alias-label-primary,#1a1a1a);padding-left:2px}
.rk-ask-role{font-size:10.5px;letter-spacing:.04em;color:var(--dsw-alias-label-tertiary,#8a8a8a);margin-bottom:1px}
      .rk-ask-text{white-space:pre-wrap;overflow-wrap:anywhere}
      .rk-ask-md{white-space:normal}
      .rk-ask-md p{margin:0 0 7px;white-space:pre-wrap}
      .rk-ask-md>:last-child{margin-bottom:0}
      .rk-ask-md>:first-child{margin-top:0}
      .rk-ask-md h2,.rk-ask-md h3,.rk-ask-md h4{margin:11px 0 4px;font-size:13px;line-height:1.45;font-weight:650;letter-spacing:.01em}
      .rk-ask-md h2{font-size:14px}
      .rk-ask-md ul,.rk-ask-md ol{margin:3px 0 8px;padding-left:20px}
      .rk-ask-md li{margin:2px 0;white-space:pre-wrap}
      .rk-ask-md strong{font-weight:650}
      .rk-ask-md code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;padding:1px 3px;border-radius:3px;background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
      .rk-ask-md .rk-ask-code{margin:6px 0 8px;padding:8px 10px;border-radius:6px;background:var(--dsw-alias-bg-base,#fff);border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));overflow-x:auto;white-space:pre}
      .rk-ask-md .rk-ask-code code{background:transparent;padding:0;font-size:11.5px;line-height:1.55}
      .rk-ask-md blockquote{margin:4px 0 8px;padding:2px 0 2px 9px;border-left:2px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));color:var(--dsw-alias-label-secondary,#555)}
      .rk-ask-md hr{margin:9px 0;border:0;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}
.rk-ask-note{padding:4px 12px 0;font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8a8a8a);flex:0 0 auto}
.rk-ask-error{margin:6px 12px 0;padding:7px 9px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover-danger,rgba(236,19,19,.06));color:var(--dsw-alias-state-error-primary,#d33);font-size:12px;line-height:1.55;overflow-wrap:anywhere;flex:0 0 auto}
.rk-ask-compose{flex:0 0 auto;display:flex;flex-direction:column;gap:6px;padding:8px 12px 10px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}
.rk-ask-buttons{display:flex;align-items:center;flex-wrap:wrap;justify-content:flex-end;gap:4px}

.rk-word-item{display:flex;flex-direction:column;gap:4px;padding:10px 2px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}
.rk-word-head{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 8px;min-width:0;overflow-wrap:anywhere}
.rk-word-en{font-family:var(--rk-serif);font-size:16px;font-weight:700;overflow-wrap:anywhere}
.rk-word-zh{color:var(--dsw-alias-label-secondary,#555);overflow-wrap:anywhere}
.rk-word-example{color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:12px;line-height:1.6;overflow-wrap:anywhere}

.rk-review-wrap{width:100%;max-width:600px;margin:0 auto}
.rk-review-meta{padding:2px 0 8px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:12px;font-variant-numeric:tabular-nums}
.rk-review-front{padding:12px 0 6px;font-family:var(--rk-serif);font-size:19px;line-height:1.85;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-review-back{display:flex;flex-direction:column;gap:4px;margin:10px 0;padding:12px 0;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));overflow-wrap:anywhere}
.rk-review-word{font-family:var(--rk-serif);font-size:19px;font-weight:700}
.rk-review-zh{color:var(--dsw-alias-label-secondary,#555)}
.rk-review-example{color:var(--dsw-alias-label-secondary,#555);font-size:13px;line-height:1.6}
.rk-review-mnemonic{color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:12px;line-height:1.6}
.rk-review-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:4px 0 10px}
.rk-grade-row{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:6px}
.rk-grade-btn{flex:0 1 auto;display:inline-flex;align-items:baseline;flex-wrap:wrap;gap:4px;padding:3px 9px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:12px;background:transparent;color:inherit;font-size:12px;cursor:pointer}
.rk-grade-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rk-grade-preview{color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:11px}
.rk-review-done{padding:16px 0;color:var(--dsw-alias-label-secondary,#555);line-height:1.7}
.rk-review-done-sub{margin-top:4px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:12px}

.rk-frame{flex:1 1 auto;display:block;width:100%;min-height:0;border:0;background:var(--rk-paper,#fbf6ea)}

@container rk (max-width:520px){
  .rk-page{padding:22px 17px 36px}
  .rk-prose{--rk-prose-base:17px;line-height:1.9}
  .rk-opener-title{font-size:24px}
  .rk-ui-page{padding:12px 12px 24px}
  .rk-actions{padding:6px 8px}
  .rk-immersive-label{display:none}
  .rk-theme-label{display:none}
  .rk-rail{padding:0 6px}
  .rk-mode{padding:7px 5px 5px;font-size:11.5px}
  .rk-bar{padding:5px 6px;gap:4px}
  .rk-ask-sheet{max-height:90%}
  .rk-lookup{right:8px;bottom:48px;width:calc(100% - 16px);max-height:64%}
}
@container rk (max-width:380px){
  .rk-back .rk-btn-label{display:none}
  .rk-page{padding:20px 15px 32px}
  .rk-prose{--rk-prose-base:16.5px;line-height:1.88}
  .rk-btn{padding:4px 6px}
  .rk-actions .rk-btn{padding:5px 7px}
  .rk-bar-meta{font-size:11px}
}
@container rk (min-width:760px){
  .rk-pair{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:1.9em}
}
@container rk (min-width:960px){
  .rk-prose{--rk-prose-base:19px;line-height:1.98}
  .rk-opener-title{font-size:32px}
  .rk-page{padding-top:50px}
}
@media (prefers-reduced-motion: reduce){
  .rk-root *{animation-duration:.001ms !important;animation-iteration-count:1 !important;transition-duration:.001ms !important;scroll-behavior:auto !important}
}
`
