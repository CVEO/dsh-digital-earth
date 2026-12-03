/**
 * ui/selection-css.js — modernized KPI identification card styles.
 */

export const SELECTION_CSS = `
.mv-select{width:min(384px,calc(100% - 24px));border-radius:14px;padding:13px 15px;gap:10px;border:.5px solid color-mix(in srgb,var(--mv-line) 90%,transparent);box-shadow:0 12px 32px rgba(15,23,42,.22)}
.mv-sel-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.mv-sel-badges{display:flex;align-items:center;flex-wrap:wrap;gap:5px;min-width:0}
.mv-sel-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:999px;font-size:10px;font-weight:500;line-height:1.35;color:var(--mv-dim);background:color-mix(in srgb,var(--mv-lift) 76%,transparent);border:.5px solid var(--mv-line);max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-sel-badge.is-accent{color:var(--mv-accent);border-color:color-mix(in srgb,var(--mv-accent) 38%,transparent);background:color-mix(in srgb,var(--mv-accent) 10%,transparent)}
.mv-sel-hero{display:flex;flex-direction:column;gap:4px;min-width:0}
.mv-sel-hero h3{margin:0;font-size:16px;font-weight:650;line-height:1.3;letter-spacing:-.01em;color:var(--mv-text);overflow-wrap:anywhere}
.mv-sel-sub{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;font-size:11px;color:var(--mv-dim)}
.mv-sel-addr{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-select .mv-sel-sub .coords{appearance:none;flex:none;display:inline-flex;align-items:center;gap:4px;margin:0;padding:2px 7px;border-radius:6px;border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 62%,transparent);color:var(--mv-text);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10.5px;font-variant-numeric:tabular-nums;cursor:pointer;transition:border-color .12s,background-color .12s}
.mv-select .mv-sel-sub .coords:hover{border-color:var(--mv-accent);background:color-mix(in srgb,var(--mv-accent) 12%,transparent)}
.mv-select .mv-sel-sub .coords:focus-visible{outline:2px solid var(--mv-accent);outline-offset:1px}
.mv-sel-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}
.mv-sel-kpi{display:flex;flex-direction:column;justify-content:space-between;gap:4px;padding:8px 9px;border-radius:10px;border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 46%,transparent);min-width:0}
.mv-sel-kpi.is-primary{border-color:color-mix(in srgb,var(--mv-accent) 42%,transparent);background:color-mix(in srgb,var(--mv-accent) 11%,transparent)}
.mv-sel-kpi-head{display:flex;align-items:center;justify-content:space-between;gap:4px;font-size:10px;color:var(--mv-dim)}
.mv-sel-kpi-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-sel-kpi .mv-sel-conf{width:7px;height:7px;padding:0;border:0;border-radius:50%;flex:none;display:inline-block;background:currentColor}
.mv-sel-conf.high{color:#4ade80}
.mv-sel-conf.medium{color:#f0b84b}
.mv-sel-conf.low{color:#ff8b8b}
.mv-sel-kpi-val{font-size:16px;font-weight:700;line-height:1.2;font-variant-numeric:tabular-nums;color:var(--mv-text);white-space:nowrap}
.mv-sel-kpi-val small{font-size:10.5px;font-weight:500;color:var(--mv-dim);margin-left:2px}
.mv-sel-details{border-radius:9px;border:.5px solid color-mix(in srgb,var(--mv-line) 80%,transparent);background:color-mix(in srgb,var(--mv-lift) 34%,transparent);padding:0}
.mv-sel-details>summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 9px;font-size:11px;color:var(--mv-dim);user-select:none}
.mv-sel-details>summary::-webkit-details-marker{display:none}
.mv-sel-details>summary::after{content:'▸';font-size:10px;transition:transform .14s ease;flex:none}
.mv-sel-details[open]>summary::after{transform:rotate(90deg)}
.mv-sel-details>summary:focus-visible{outline:2px solid var(--mv-accent);outline-offset:1px;border-radius:9px}
.mv-sel-details-body{display:flex;flex-direction:column;gap:5px;padding:0 9px 8px;border-top:.5px solid color-mix(in srgb,var(--mv-line) 65%,transparent);padding-top:6px}
.mv-select .props{display:flex;flex-direction:column;gap:3px;max-height:165px;overflow:auto;scrollbar-width:thin;padding:4px 0;border-bottom:0}
.mv-select .props .mv-sel-prop{display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding:2px 5px;border-radius:5px;font-size:11px;min-width:0}
.mv-select .props .mv-sel-prop:nth-child(odd){background:color-mix(in srgb,var(--mv-lift) 44%,transparent)}
.mv-select .props .mv-sel-prop span{flex:none;max-width:44%;color:var(--mv-dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-select .props .mv-sel-prop b{flex:1;min-width:0;text-align:right;font-weight:600;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-sel-actions{display:flex;flex-direction:column;gap:6px;padding-top:6px;border-top:.5px solid color-mix(in srgb,var(--mv-line) 75%,transparent)}
.mv-sel-actions-aux{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.mv-sel-actions-main{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.mv-sel-actions .mv-cta{padding:6px 9px;font-size:11px;line-height:1.35;border-radius:8px;white-space:nowrap}
.mv-sel-actions .mv-cta.mv-sel-primary{background:var(--mv-accent);border-color:var(--mv-accent);color:#fff;font-weight:500;padding:6px 12px;margin-left:auto}
.mv-sel-actions .mv-cta.mv-sel-primary:hover:not(:disabled){filter:brightness(1.06);background:var(--mv-accent);border-color:var(--mv-accent)}
.mv-sel-actions .mv-cta:disabled{opacity:.48;cursor:default}
@media(max-width:400px){.mv-sel-kpis{grid-template-columns:1fr 1fr}}
`
