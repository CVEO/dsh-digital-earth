export const PLACE_RESULTS_CSS = `
.mv-places ul{list-style:none;margin:0;padding:6px 0 0;border-top:.5px solid var(--mv-line);display:flex;flex-direction:column;gap:2px}
.mv-places.is-nearby{padding:0;gap:0;overflow:hidden}
.mv-places-row{gap:2px;width:100%;min-height:var(--mv-h-touch);text-align:left;padding:7px 8px;color:inherit;background:none;border:0;border-radius:var(--mv-r-md);font:inherit;cursor:pointer;overflow-wrap:anywhere;transition:background-color var(--mv-dur-1) var(--mv-ease);--mv-place-match:light-dark(#1d4ed8,#9fd7ff)}
.mv-places-row strong{font-size:var(--mv-fs-xl);font-weight:500;color:var(--mv-text)}
.mv-places-row mark{background:none;color:var(--mv-place-match);font-weight:700}
.mv-places-row:hover,.mv-places-row:focus-visible{background:var(--mv-lift)}
.mv-places-row[aria-current="location"]{background:var(--mv-lift);box-shadow:inset 2px 0 var(--mv-accent)}
.mv-place-related{display:flex;flex-wrap:wrap;gap:4px;padding:3px 8px 6px}
.mv-nearby-view{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;overflow:hidden}
.mv-nearby-head{flex:none;display:flex;flex-direction:column;gap:7px;padding:9px 10px 8px;border-bottom:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-glass-strong) 88%,transparent)}
.mv-nearby-top{display:flex;align-items:center;gap:6px;min-width:0}
.mv-nearby-title{flex:1;min-width:0;font-size:var(--mv-fs-xl);font-weight:600;color:var(--mv-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mv-nearby-top-actions{display:flex;align-items:center;gap:4px;flex:none}
.mv-nearby-tool{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:26px;padding:0 8px;border:.5px solid var(--mv-line);border-radius:var(--mv-r-sm);background:color-mix(in srgb,var(--mv-glass-strong) 72%,transparent);color:var(--mv-text);font:inherit;font-size:var(--mv-fs-sm);font-weight:500;cursor:pointer;white-space:nowrap;transition:border-color var(--mv-dur-1) var(--mv-ease),background-color var(--mv-dur-1) var(--mv-ease)}
.mv-nearby-tool.is-icon{width:26px;padding:0}
.mv-nearby-tool:hover,.mv-nearby-tool[aria-expanded="true"]{border-color:color-mix(in srgb,var(--mv-accent) 55%,var(--mv-line));background:var(--mv-lift)}
.mv-nearby-row{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}
.mv-nearby-seg{display:inline-flex;align-items:center;padding:2px;border:.5px solid var(--mv-line);border-radius:var(--mv-r-sm);background:var(--mv-input);flex:none}
.mv-nearby-seg button{height:22px;padding:0 7px;border:.5px solid transparent;border-radius:calc(var(--mv-r-sm) - 2px);background:transparent;color:var(--mv-dim);font:inherit;font-size:var(--mv-fs-sm);cursor:pointer;white-space:nowrap;transition:background-color var(--mv-dur-1) var(--mv-ease),color var(--mv-dur-1) var(--mv-ease),border-color var(--mv-dur-1) var(--mv-ease)}
.mv-nearby-seg button[aria-pressed="true"]{background:var(--mv-glass-strong);color:var(--mv-text);border-color:var(--mv-line);font-weight:600}
.mv-nearby-seg.is-primary button[aria-pressed="true"]{background:var(--mv-accent);color:var(--mv-on-accent);border-color:transparent;font-weight:600}
.mv-nearby-seg button:disabled{opacity:.45;cursor:default}
.mv-nearby-filter{flex:1;min-width:0;height:26px!important;border-radius:var(--mv-r-sm)!important;font-size:var(--mv-fs-md)!important;padding:0 8px!important}
.mv-nearby-chips{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.mv-nearby-chip{display:inline-flex;align-items:center;gap:4px;height:23px;padding:0 7px;border:.5px solid var(--mv-line);border-radius:var(--mv-r-pill);background:var(--mv-input);color:var(--mv-dim);font:inherit;font-size:var(--mv-fs-sm);cursor:pointer;opacity:.55;transition:opacity var(--mv-dur-1) var(--mv-ease),border-color var(--mv-dur-1) var(--mv-ease),background-color var(--mv-dur-1) var(--mv-ease)}
.mv-nearby-chip[aria-pressed="true"]{opacity:1;color:var(--mv-text);border-color:color-mix(in srgb,var(--mv-swatch) 48%,var(--mv-line));background:color-mix(in srgb,var(--mv-swatch) 11%,var(--mv-glass-strong))}
.mv-nearby-chip i{width:7px;height:7px;border-radius:50%;background:var(--mv-swatch);flex:none}
.mv-nearby-chip b{font-weight:600;font-variant-numeric:tabular-nums}
.mv-nearby-status{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:var(--mv-fs-sm);color:var(--mv-dim)}
.mv-nearby-status-meta{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}
.mv-nearby-warn{color:var(--mv-warn);font-weight:500}
.mv-nearby-info{display:grid;gap:4px;padding:7px 9px;border-radius:var(--mv-r-md);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 62%,transparent);font-size:var(--mv-fs-sm);color:var(--mv-dim);line-height:1.45}
.mv-nearby-body{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;padding:7px 9px 58px;display:flex;flex-direction:column;gap:8px;scrollbar-width:thin}
.mv-nearby-skeleton{display:flex;flex-direction:column;gap:6px;padding:2px 0}
.mv-nearby-skel-card{display:flex;flex-direction:column;gap:6px;padding:9px 10px;border-radius:var(--mv-r-md);border:.5px solid color-mix(in srgb,var(--mv-line) 55%,transparent);background:color-mix(in srgb,var(--mv-lift) 45%,transparent)}
.mv-nearby-skel-line{display:block;border-radius:var(--mv-r-xs);background:color-mix(in srgb,var(--mv-dim) 18%,transparent);animation:mv-skel-pulse 1.4s ease-in-out infinite}
.mv-nearby-skel-line.is-title{height:12px;width:62%}
.mv-nearby-skel-line.is-sub{height:9px;width:44%}
@keyframes mv-skel-pulse{0%,100%{opacity:.45}50%{opacity:.9}}
.mv-nearby-bucket{display:flex;flex-direction:column;gap:4px}
.mv-nearby-bucket-head{display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;padding:4px 7px;border:0;border-radius:var(--mv-r-sm);background:color-mix(in srgb,var(--mv-lift) 60%,transparent);color:var(--mv-text);font:inherit;font-size:var(--mv-fs-md);font-weight:600;cursor:pointer;text-align:left}
.mv-nearby-bucket-head span{color:var(--mv-dim);font-weight:500;font-variant-numeric:tabular-nums}
.mv-nearby-list{list-style:none!important;margin:0!important;padding:0!important;border-top:0!important;display:flex;flex-direction:column;gap:4px}
.mv-nearby-entry{display:flex;align-items:stretch;gap:2px;border-radius:var(--mv-r-md);border:.5px solid color-mix(in srgb,var(--mv-line) 68%,transparent);background:color-mix(in srgb,var(--mv-glass-strong) 56%,transparent);overflow:hidden;transition:border-color var(--mv-dur-1) var(--mv-ease),background-color var(--mv-dur-1) var(--mv-ease)}
.mv-nearby-entry:hover{border-color:color-mix(in srgb,var(--mv-accent) 32%,var(--mv-line));background:var(--mv-lift)}
.mv-nearby-entry.is-selected{border-color:var(--mv-accent);background:color-mix(in srgb,var(--mv-accent) 10%,var(--mv-glass-strong))}
.mv-nearby-swatch{width:3px;flex:none;background:var(--mv-swatch);transition:width var(--mv-dur-1) var(--mv-ease)}
.mv-nearby-entry.is-selected .mv-nearby-swatch{width:4px}
.mv-nearby-card{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;padding:6px 8px;border:0;background:none;color:inherit;text-align:left;font:inherit;cursor:pointer}
.mv-nearby-card-top{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0}
.mv-nearby-card-top strong{flex:1;min-width:0;font-size:var(--mv-fs-lg);font-weight:600;color:var(--mv-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mv-nearby-dist{flex:none;font-size:var(--mv-fs-sm);color:var(--mv-dim);font-variant-numeric:tabular-nums;white-space:nowrap}
.mv-nearby-card-sub{display:flex;align-items:center;gap:5px;min-width:0;font-size:var(--mv-fs-sm);color:var(--mv-dim)}
.mv-nearby-card-sub span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-nearby-badge{flex:none;display:inline-flex;align-items:center;gap:3px;padding:1px 5px;border-radius:var(--mv-r-xs);font-size:var(--mv-fs-xs);font-weight:500;white-space:nowrap}
.mv-nearby-badge.is-up{background:var(--mv-input);color:var(--mv-text)}
.mv-nearby-badge.is-down{background:var(--mv-input);color:var(--mv-dim)}
.mv-nearby-badge.is-river{background:color-mix(in srgb,var(--mv-accent) 12%,transparent);color:var(--mv-accent)}
.mv-nearby-audit-row{display:flex;align-items:center;flex-wrap:wrap;gap:4px;margin-top:2px}
.mv-nearby-star{flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;border:0;background:none;color:var(--mv-dim);font-size:var(--mv-fs-xl);cursor:pointer;transition:color var(--mv-dur-1) var(--mv-ease),background-color var(--mv-dur-1) var(--mv-ease)}
.mv-nearby-star:hover{color:var(--mv-text);background:var(--mv-lift)}
.mv-nearby-star[aria-pressed="true"]{color:var(--mv-warn)}
.mv-nearby-detail{flex:none;display:flex;flex-direction:column;gap:6px;padding:8px 10px;border-bottom:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-swatch) 7%,var(--mv-glass-strong))}
.mv-nearby-detail-head{display:flex;align-items:center;gap:6px;min-width:0}
.mv-nearby-detail-dot{width:8px;height:8px;border-radius:50%;background:var(--mv-swatch);flex:none}
.mv-nearby-detail-head strong{flex:1;min-width:0;font-size:var(--mv-fs-lg);font-weight:600;color:var(--mv-text);overflow-wrap:anywhere}
.mv-nearby-detail-loading{font-size:var(--mv-fs-xs);color:var(--mv-dim)}
.mv-nearby-detail-grid{margin:0;display:grid;gap:3px;font-size:var(--mv-fs-sm)}
.mv-nearby-detail-row{display:grid;grid-template-columns:44px minmax(0,1fr);gap:6px;align-items:baseline}
.mv-nearby-detail-row dt{color:var(--mv-dim);font-size:var(--mv-fs-xs);white-space:nowrap}
.mv-nearby-detail-row dd{margin:0;color:var(--mv-text);overflow-wrap:anywhere;line-height:1.4}
.mv-nearby-detail-osm{display:flex;flex-wrap:wrap;gap:3px 8px}
.mv-nearby-detail-kv a{color:var(--mv-accent);text-decoration:none}
.mv-nearby-detail-kv a:hover{text-decoration:underline}
.mv-nearby-detail-coord{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap}
.mv-nearby-detail-coord code{font-size:var(--mv-fs-xs);color:var(--mv-text);font-variant-numeric:tabular-nums}
.mv-nearby-detail-actions{display:flex;align-items:center;flex-wrap:wrap;gap:5px;padding-top:2px}
.mv-nearby-detail-actions a.mv-nearby-tool{text-decoration:none}
.mv-nearby-tool.is-accent{background:var(--mv-accent);color:var(--mv-on-accent);border-color:transparent}
.mv-nearby-tool.is-accent:hover{filter:brightness(1.06);background:var(--mv-accent)}
.mv-nearby-tag{flex:none;padding:0 5px;border-radius:var(--mv-r-xs);background:color-mix(in srgb,var(--mv-swatch) 13%,transparent);color:var(--mv-text);font-size:var(--mv-fs-xs)}
.mv-nearby-ext{flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;color:var(--mv-dim);text-decoration:none}
.mv-nearby-ext:hover{color:var(--mv-accent);background:var(--mv-lift)}
.mv-nearby-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:24px 12px;text-align:center;color:var(--mv-dim);font-size:var(--mv-fs-md)}
.mv-nearby-foot{flex:none;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 10px;border-top:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-glass-strong) 92%,transparent);font-size:var(--mv-fs-sm);color:var(--mv-dim)}
.mv-place-child-chips .mv-place-chip{font-size:.9em}
.mv-place-related .mv-places-query{display:flex;flex:1;min-width:0}
.mv-place-related .mv-place-related{padding:0}
.mv-places-row span{font-size:var(--mv-fs-md);color:var(--mv-dim)}
.mv-places-row .mv-place-summary{display:block;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mv-place-details{display:grid;flex-basis:100%;gap:3px;color:var(--mv-dim);font-size:var(--mv-fs-md);overflow-wrap:anywhere}
.mv-place-actions{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.mv-place-ai{display:grid;gap:6px}
.mv-place-ai>label:first-child{gap:8px;cursor:pointer}
.mv-place-model-row{display:flex;align-items:center;gap:8px}
.mv-place-model-row .mv-place-control{flex:1;min-width:0}
.mv-place-model-row>.mv-place-link{white-space:nowrap}
.mv-place-chip{display:inline-flex;align-items:center;gap:4px;min-height:var(--mv-h-md);padding:2px 7px;border:1px solid var(--mv-line);border-radius:var(--mv-r-pill);background:var(--mv-glass-strong);color:var(--mv-text);font:inherit;cursor:pointer}
.mv-place-chip[aria-pressed="true"]{border-color:var(--mv-accent);background:var(--mv-lift)}
.mv-place-chip:disabled{opacity:.45;cursor:default}
.mv-place-overlay{position:absolute;inset:0;z-index:7;pointer-events:none;overflow:hidden}
.mv-place-anchor{position:absolute;top:0;left:0;z-index:3;will-change:transform;pointer-events:none}
.mv-place-reticle{position:absolute;top:0;left:0;box-sizing:border-box;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;background:var(--mv-swatch);border:2.5px solid #f8fafc;box-shadow:var(--mv-shadow)}
.mv-place-reticle::before{content:'';position:absolute;inset:-6px;border-radius:50%;background:color-mix(in srgb,var(--mv-swatch) 26%,transparent);pointer-events:none}
.mv-place-anchor.is-ref .mv-place-reticle{width:14px;height:14px;margin:-7px 0 0 -7px}
.mv-place-pill{position:absolute;left:0;bottom:14px;transform:translateX(-50%);display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:var(--mv-r-md);border:1px solid color-mix(in srgb,#f8fafc 22%,transparent);background:color-mix(in srgb,#0f172a 88%,transparent);color:#f8fafc;font:600 var(--mv-fs-xl)/1.25 var(--mv-font-stack);white-space:nowrap;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);box-shadow:var(--mv-shadow)}
.mv-place-pill i{width:7px;height:7px;border-radius:50%;background:var(--mv-swatch);flex:none}
.mv-place-scope-tag{position:absolute;top:0;left:0;z-index:2;transform:translate(-50%,-100%);padding:3px 9px;border-radius:var(--mv-r-pill);border:1px solid color-mix(in srgb,#f8fafc 20%,transparent);background:color-mix(in srgb,#0f172a 84%,transparent);color:#f8fafc;font:600 var(--mv-fs-xs)/1.3 var(--mv-font-stack);white-space:nowrap;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:var(--mv-shadow)}
.mv-place-pin{position:absolute;top:0;left:0;z-index:1;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;padding:0;border:2px solid #f8fafc;border-radius:50%;background:var(--mv-swatch);color:#f8fafc;cursor:pointer;pointer-events:auto;will-change:transform;box-shadow:var(--mv-shadow);transition:width var(--mv-dur-1) var(--mv-ease),height var(--mv-dur-1) var(--mv-ease),margin var(--mv-dur-1) var(--mv-ease)}
.mv-place-pin.is-badge{width:26px;height:26px;margin:-13px 0 0 -13px}
.mv-place-pin.is-badge svg{width:15px;height:15px;display:block}
.mv-place-pin.is-dot{width:11px;height:11px;margin:-5.5px 0 0 -5.5px;border-width:1.5px}
.mv-place-overlay.is-far .mv-place-pin.is-badge{width:20px;height:20px;margin:-10px 0 0 -10px;border-width:1.5px}
.mv-place-overlay.is-far .mv-place-pin.is-badge svg{width:12px;height:12px}
.mv-place-overlay.is-far .mv-place-pin.is-dot{width:9px;height:9px;margin:-4.5px 0 0 -4.5px}
.mv-place-pin.is-hovered,.mv-place-pin.is-selected{z-index:5}
.mv-place-pin.is-hovered::before,.mv-place-pin.is-selected::before{content:'';position:absolute;inset:-6px;border-radius:50%;background:color-mix(in srgb,var(--mv-swatch) 30%,transparent);pointer-events:none}
.mv-place-pin.is-badge.is-selected,.mv-place-pin.is-badge.is-hovered,.mv-place-overlay.is-far .mv-place-pin.is-badge.is-selected,.mv-place-overlay.is-far .mv-place-pin.is-badge.is-hovered{width:32px;height:32px;margin:-16px 0 0 -16px;border-width:2px}
.mv-place-pin.is-badge.is-selected svg,.mv-place-pin.is-badge.is-hovered svg{width:17px;height:17px}
.mv-place-pin.is-dot.is-selected,.mv-place-pin.is-dot.is-hovered,.mv-place-overlay.is-far .mv-place-pin.is-dot.is-selected,.mv-place-overlay.is-far .mv-place-pin.is-dot.is-hovered{width:16px;height:16px;margin:-8px 0 0 -8px}
.mv-place-pin-label{position:absolute;left:50%;bottom:calc(100% + 7px);transform:translateX(-50%);padding:4px 9px;border-radius:var(--mv-r-sm);border:1px solid color-mix(in srgb,#f8fafc 20%,transparent);background:color-mix(in srgb,#0f172a 88%,transparent);color:#f8fafc;font:600 var(--mv-fs-sm)/1.25 var(--mv-font-stack);white-space:nowrap;pointer-events:none;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:var(--mv-shadow)}
@media(pointer:coarse){.mv-place-chip{min-height:var(--mv-h-touch)}}
`
