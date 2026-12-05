/**
 * ui/spatial-css.js — cohesive visual polish for all Spatial Analysis panels
 * (profile, sunlight, flood, clip, skyline, earthwork) and result KPI cards.
 */

export const SPATIAL_CSS = `
.mv-sp{display:flex;flex-direction:column;gap:9px;min-width:0}
.mv-sp-lead{margin:0;padding:7px 9px;border-radius:var(--mv-r-md);background:color-mix(in srgb,var(--mv-lift) 54%,transparent);border:.5px solid color-mix(in srgb,var(--mv-line) 75%,transparent);color:var(--mv-dim);font-size:var(--mv-fs-md);line-height:1.5;text-wrap:pretty}
.mv-sp-card{display:flex;flex-direction:column;gap:7px;padding:9px 10px;border-radius:var(--mv-r-lg);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-bg) 42%,transparent);min-width:0}
.mv-sp-card-head{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}
.mv-sp-card-title{font-size:var(--mv-fs-md);font-weight:600;color:var(--mv-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-sp-status{display:inline-flex;align-items:center;gap:5px;padding:2px 7px;border-radius:var(--mv-r-pill);font-size:var(--mv-fs-xs);font-weight:500;line-height:1.35;flex:none;border:.5px solid var(--mv-line);color:var(--mv-dim);background:color-mix(in srgb,var(--mv-lift) 62%,transparent);font-variant-numeric:tabular-nums;max-width:165px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-sp-status::before{content:'';width:6px;height:6px;border-radius:50%;flex:none;background:currentColor}
.mv-sp-status.is-ready{color:var(--mv-ok);border-color:color-mix(in srgb,var(--mv-ok) 35%,transparent);background:color-mix(in srgb,var(--mv-ok) 11%,transparent)}
.mv-sp-status.is-warn{color:var(--mv-warn);border-color:color-mix(in srgb,var(--mv-warn) 38%,transparent);background:color-mix(in srgb,var(--mv-warn) 12%,transparent)}
.mv-sp-meta{margin:0;font-size:var(--mv-fs-sm);line-height:1.4;color:var(--mv-dim);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.mv-sp-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
.mv-sp-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.mv-sp-field>span{font-size:var(--mv-fs-sm);font-weight:500;color:var(--mv-dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-sp-field select,.mv-sp-field input[type="number"],.mv-sp-field input[type="date"]{box-sizing:border-box;width:100%;height:28px;min-width:0;padding:0 8px;border-radius:var(--mv-r-sm);border:.5px solid var(--mv-line);background:var(--mv-input);color:var(--mv-text);font:inherit;font-size:var(--mv-fs-lg);font-variant-numeric:tabular-nums;outline:none;transition:border-color var(--mv-dur-1),box-shadow var(--mv-dur-1)}
.mv-sp-field select:focus,.mv-sp-field input[type="number"]:focus,.mv-sp-field input[type="date"]:focus{border-color:var(--mv-accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--mv-accent) 18%,transparent)}
.mv-sp-inline{display:flex;align-items:center;gap:6px;min-width:0}
.mv-sp-inline>.mv-sp-field{flex:1;min-width:0}
.mv-sp-inline>.mv-cta{flex:none;height:28px;padding:0 10px;display:inline-flex;align-items:center;justify-content:center}
.mv-sp-seg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;padding:3px;border-radius:var(--mv-r-md);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 48%,transparent)}
.mv-sp-seg-btn{appearance:none;border:0;border-radius:var(--mv-r-sm);background:transparent;color:var(--mv-dim);font:inherit;font-size:var(--mv-fs-md);font-weight:500;padding:5px 6px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background-color var(--mv-dur-1),color var(--mv-dur-1),box-shadow var(--mv-dur-1)}
.mv-sp-seg-btn:hover{color:var(--mv-text)}
.mv-sp-seg-btn.on,.mv-sp-seg-btn[aria-pressed="true"]{background:var(--mv-glass-strong);color:var(--mv-text);box-shadow:0 1px 3px rgba(15,23,42,.12);font-weight:600}
.mv-sp-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.mv-sp-actions .mv-cta{width:100%;min-height:28px;padding:5px 8px;display:inline-flex;align-items:center;justify-content:center}
.mv-sp-run{width:100%;min-height:32px;padding:7px 12px;font-weight:600;border-radius:var(--mv-r-md);display:inline-flex;align-items:center;justify-content:center}
.mv-sp-hint-inline{margin:0;padding:5px 8px;border-radius:var(--mv-r-sm);background:color-mix(in srgb,var(--mv-accent) 10%,transparent);border:.5px solid color-mix(in srgb,var(--mv-accent) 30%,transparent);color:var(--mv-text);font-size:var(--mv-fs-sm);line-height:1.45}
.mv-sp-active-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 9px;border-radius:var(--mv-r-md);border:.5px solid color-mix(in srgb,var(--mv-accent) 32%,transparent);background:color-mix(in srgb,var(--mv-accent) 9%,transparent);font-size:var(--mv-fs-md);color:var(--mv-text)}
.mv-sp-active-row .name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
/* Upgraded SunTimeline controls */
.mv-tools .mv-sun{margin:0;padding:0;border:0;background:transparent;display:flex;flex-direction:column;gap:9px}
.mv-sun-hero{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 10px;border-radius:var(--mv-r-lg);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-bg) 45%,transparent)}
.mv-sun-hero-left{display:flex;flex-direction:column;gap:2px;min-width:0}
.mv-sun-hero-left b{font-size:var(--mv-fs-xl);font-weight:650;color:var(--mv-text)}
.mv-sun-hero .mv-sun-clock{margin-left:0;font-size:19px;font-weight:700;line-height:1.15;letter-spacing:-.02em;color:var(--mv-accent);font-variant-numeric:tabular-nums}
.mv-sun-toggle{display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border-radius:var(--mv-r-pill);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 62%,transparent);font-size:var(--mv-fs-md);font-weight:500;color:var(--mv-text);cursor:pointer;user-select:none}
.mv-sun-toggle:has(input:checked){border-color:color-mix(in srgb,var(--mv-accent) 45%,transparent);background:color-mix(in srgb,var(--mv-accent) 14%,transparent);color:var(--mv-accent)}
.mv-sun-toggle input{accent-color:var(--mv-accent);margin:0;cursor:pointer}
.mv-sun-range{width:100%;height:6px;accent-color:var(--mv-accent);cursor:pointer;margin:2px 0}
.mv-sun-playback{display:flex;align-items:center;justify-content:space-between;gap:6px}
.mv-sun-play{padding:4px 10px;font-size:var(--mv-fs-md);font-weight:600;line-height:1.35;border-radius:var(--mv-r-sm);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 60%,transparent);color:var(--mv-text);cursor:pointer;white-space:nowrap}
.mv-sun-play.on{background:var(--mv-accent);border-color:var(--mv-accent);color:var(--mv-on-accent)}
.mv-sun-speeds{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:var(--mv-r-sm);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 48%,transparent)}
.mv-sun-speed{padding:3px 7px;font-size:var(--mv-fs-xs);font-weight:500;line-height:1.3;border:0;border-radius:var(--mv-r-xs);background:transparent;color:var(--mv-dim);cursor:pointer;font-variant-numeric:tabular-nums}
.mv-sun-speed.on{background:var(--mv-glass-strong);color:var(--mv-text);font-weight:600;box-shadow:0 1px 2px rgba(15,23,42,.1)}
.mv-sun-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
.mv-sun-metric{display:flex;flex-direction:column;gap:2px;padding:7px 9px;border-radius:var(--mv-r-md);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 42%,transparent)}
.mv-sun-metric span{font-size:var(--mv-fs-xs);color:var(--mv-dim)}
.mv-sun-metric b{font-size:14px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--mv-text)}
.mv-sun-checks{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.mv-sun-check{display:inline-flex;align-items:center;gap:6px;padding:5px 8px;border-radius:var(--mv-r-md);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 38%,transparent);font-size:var(--mv-fs-md);color:var(--mv-text);cursor:pointer;min-width:0}
.mv-sun-check input{accent-color:var(--mv-accent);margin:0;flex:none}
/* Analysis Result Card KPI tiles + cleaner stat rows */
.mv-analysis-kpis{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:2px 0 4px}
.mv-analysis-kpis.cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}
.mv-analysis-kpi{display:flex;flex-direction:column;gap:2px;padding:7px 8px;border-radius:var(--mv-r-md);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 46%,transparent);min-width:0}
.mv-analysis-kpi.is-accent{border-color:color-mix(in srgb,var(--mv-accent) 42%,transparent);background:color-mix(in srgb,var(--mv-accent) 11%,transparent)}
.mv-analysis-kpi span{font-size:var(--mv-fs-xs);color:var(--mv-dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-analysis-kpi b{font-size:var(--mv-fs-2xl);font-weight:700;line-height:1.25;font-variant-numeric:tabular-nums;color:var(--mv-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-analysis .stat{padding:3px 6px;border-radius:var(--mv-r-sm)}
.mv-analysis .stat:nth-of-type(even){background:color-mix(in srgb,var(--mv-lift) 38%,transparent)}
@container (max-width:250px){.mv-sp-grid,.mv-analysis-kpis.cols-3{grid-template-columns:repeat(2,minmax(0,1fr))}}
`
