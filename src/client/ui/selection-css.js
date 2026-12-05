/**
 * ui/selection-css.js — modernized KPI identification card styles.
 */

export const SELECTION_CSS = `
.mv-select{width:min(384px,calc(100% - 24px));border-radius:var(--mv-r-xl);padding:13px 15px;gap:10px;border:.5px solid color-mix(in srgb,var(--mv-line) 90%,transparent);box-shadow:0 12px 32px rgba(15,23,42,.22)}
.mv-sel-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.mv-sel-badges{display:flex;align-items:center;flex-wrap:wrap;gap:5px;min-width:0}
.mv-sel-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:var(--mv-r-pill);font-size:var(--mv-fs-xs);font-weight:500;line-height:1.35;color:var(--mv-dim);background:color-mix(in srgb,var(--mv-lift) 76%,transparent);border:.5px solid var(--mv-line);max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-sel-badge.is-accent{color:var(--mv-accent);border-color:color-mix(in srgb,var(--mv-accent) 38%,transparent);background:color-mix(in srgb,var(--mv-accent) 10%,transparent)}
.mv-sel-hero{display:flex;flex-direction:column;gap:4px;min-width:0}
.mv-sel-hero h3{margin:0;font-size:16px;font-weight:650;line-height:1.3;letter-spacing:-.01em;color:var(--mv-text);overflow-wrap:anywhere}
.mv-sel-sub{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;font-size:var(--mv-fs-md);color:var(--mv-dim)}
.mv-sel-addr{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-select .mv-sel-sub .coords{appearance:none;flex:none;display:inline-flex;align-items:center;gap:4px;margin:0;padding:2px 7px;border-radius:var(--mv-r-sm);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 62%,transparent);color:var(--mv-text);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:var(--mv-fs-sm);font-variant-numeric:tabular-nums;cursor:pointer;transition:border-color var(--mv-dur-1),background-color var(--mv-dur-1)}
.mv-select .mv-sel-sub .coords:hover{border-color:var(--mv-accent);background:color-mix(in srgb,var(--mv-accent) 12%,transparent)}
.mv-select .mv-sel-sub .coords:focus-visible{outline:2px solid var(--mv-ring);outline-offset:1px}
.mv-sel-reading{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:8px 0;color:var(--mv-dim)}
.mv-sel-reading strong{font-size:19px;font-variant-numeric:tabular-nums;color:var(--mv-text)}
.mv-sel-details{border-radius:var(--mv-r-md);border:.5px solid color-mix(in srgb,var(--mv-line) 80%,transparent);background:color-mix(in srgb,var(--mv-lift) 34%,transparent);padding:0}
.mv-sel-details>summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 9px;font-size:var(--mv-fs-md);color:var(--mv-dim);user-select:none}
.mv-sel-details>summary::-webkit-details-marker{display:none}
.mv-sel-details>summary::after{content:'▸';font-size:var(--mv-fs-xs);transition:transform var(--mv-dur-2) var(--mv-ease);flex:none}
.mv-sel-details[open]>summary::after{transform:rotate(90deg)}
.mv-sel-details>summary:focus-visible{outline:2px solid var(--mv-ring);outline-offset:1px;border-radius:var(--mv-r-md)}
.mv-sel-details-body{display:flex;flex-direction:column;gap:5px;padding:0 9px 8px;border-top:.5px solid color-mix(in srgb,var(--mv-line) 65%,transparent);padding-top:6px}
.mv-select .props{display:flex;flex-direction:column;gap:3px;max-height:165px;overflow:auto;scrollbar-width:thin;padding:4px 0;border-bottom:0}
.mv-select .props .mv-sel-prop{display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding:2px 5px;border-radius:var(--mv-r-xs);font-size:var(--mv-fs-md);min-width:0}
.mv-select .props .mv-sel-prop:nth-child(odd){background:color-mix(in srgb,var(--mv-lift) 44%,transparent)}
.mv-select .props .mv-sel-prop span{flex:none;max-width:44%;color:var(--mv-dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-select .props .mv-sel-prop b{flex:1;min-width:0;text-align:right;font-weight:600;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-sel-actions{display:grid;gap:8px;padding-top:8px;border-top:1px solid var(--mv-line)}
.mv-sel-action-bar{display:flex;align-items:center;flex-wrap:wrap;justify-content:space-between;gap:6px 10px}
.mv-sel-actions-main{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:6px;margin-inline-start:auto;min-width:0}
.mv-sel-actions .mv-cta,.mv-sel-more,.mv-sel-more-items button{min-height:32px;padding:6px 10px;border-radius:var(--mv-r-md);font-size:var(--mv-fs-xl);line-height:1.35}
.mv-sel-actions .mv-cta{font-weight:600}
.mv-sel-more{display:inline-flex;align-items:center;gap:7px;border:1px solid transparent;background:none;color:var(--mv-dim);cursor:pointer}
.mv-sel-more::after{content:'';width:5px;height:5px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:translateY(-1px) rotate(45deg)}
.mv-sel-more[aria-expanded=true]::after{transform:translateY(1px) rotate(225deg)}
.mv-sel-more:hover,.mv-sel-more[aria-expanded=true]{background:var(--mv-lift);border-color:var(--mv-line);color:var(--mv-text)}
.mv-sel-more-items{display:grid;padding:4px;border:1px solid var(--mv-line);border-radius:var(--mv-r-lg);background:var(--mv-input)}
.mv-sel-action-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr));gap:2px}
.mv-sel-export{border-top:1px solid var(--mv-line);margin-top:4px;padding-top:4px}
.mv-select .mv-sel-more-items button{width:100%;min-width:0;border:0;background:transparent;color:var(--mv-text);text-align:start;white-space:normal;overflow-wrap:anywhere}
.mv-select .mv-sel-more-items button:hover:enabled{background:var(--mv-lift)}
.mv-sel-actions button:disabled{opacity:.48;cursor:default}
.mv-sel-ai-status{margin:0;color:var(--mv-dim);font-size:var(--mv-fs-xl)}
.mv-sel-details-body p{margin:0;overflow-wrap:anywhere}
.mv-select .mv-sel-sub{flex-wrap:wrap}
.mv-sel-actions .mv-sel-primary{background:var(--mv-accent);border-color:var(--mv-accent);color:var(--mv-on-accent)}
.mv-sel-actions .mv-sel-primary:hover:not(:disabled){filter:brightness(1.06);background:var(--mv-accent);border-color:var(--mv-accent)}
@media (pointer:coarse){.mv-sel-actions .mv-cta,.mv-sel-more,.mv-select .mv-sel-more-items button{min-height:40px}}
@container (max-width:400px){.mv-sel-kpis{grid-template-columns:1fr 1fr}}
`
