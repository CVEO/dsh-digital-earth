/**
 * ui/ion-css.js — refined styling for the Cesium ion connection & preset card.
 */

export const ION_CSS = `
.mv-ion-card{display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:11px;border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 36%,var(--mv-glass-strong))}
.mv-ion-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:8px;border-bottom:.5px solid color-mix(in srgb,var(--mv-line) 75%,transparent)}
.mv-ion-title{display:flex;align-items:center;gap:8px;min-width:0;color:var(--mv-text)}
.mv-ion-title>svg{flex:none;color:var(--mv-accent)}
.mv-ion-title>span{display:flex;flex-direction:column;gap:1px;min-width:0}
.mv-ion-title b{font-size:12.5px;font-weight:600;line-height:1.3;color:var(--mv-text)}
.mv-ion-title em{font-style:normal;font-size:11px;color:var(--mv-dim);line-height:1.35}
.mv-ion-head-actions{display:flex;align-items:center;gap:4px;flex:none}
.mv-ion-close{appearance:none;border:0;background:transparent;color:var(--mv-dim);width:26px;height:26px;border-radius:7px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-size:14px;line-height:1;transition:background .12s,color .12s}
.mv-ion-close:hover{background:var(--mv-lift);color:var(--mv-text)}
.mv-ion-close:focus-visible{outline:2px solid var(--mv-accent);outline-offset:1px}
.mv-ion-fields{display:flex;flex-direction:column;gap:9px}
.mv-ion-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.mv-ion-presets{display:flex;flex-direction:column;gap:5px}
.mv-ion-presets-label{font-size:10.5px;color:var(--mv-dim)}
.mv-ion-chip-row{display:flex;flex-wrap:wrap;gap:6px}
.mv-ion-chip{appearance:none;display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:8px;border:.5px solid var(--mv-line);background:var(--mv-glass-strong);color:var(--mv-text);font:inherit;font-size:11.5px;cursor:pointer;transition:border-color .14s,background-color .14s}
.mv-ion-chip code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10.5px;color:var(--mv-dim)}
.mv-ion-chip:hover{border-color:var(--mv-accent);background:color-mix(in srgb,var(--mv-accent) 10%,var(--mv-glass-strong))}
.mv-ion-chip.is-active{border-color:var(--mv-accent);background:color-mix(in srgb,var(--mv-accent) 16%,var(--mv-glass-strong));font-weight:500}
.mv-ion-chip.is-active code{color:var(--mv-accent)}
.mv-ion-chip:focus-visible{outline:2px solid var(--mv-accent);outline-offset:1px}
.mv-ion-banner{margin:0;padding:8px 10px;border-radius:8px;border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 55%,transparent);color:var(--mv-dim);font-size:11.5px;line-height:1.5}
.mv-ion-banner.is-ok{border-left:2.5px solid #3ddc97;background:color-mix(in srgb,#3ddc97 9%,transparent);color:var(--mv-text)}
.mv-ion-banner.is-busy{border-left:2.5px solid var(--mv-accent);background:color-mix(in srgb,var(--mv-accent) 9%,transparent);color:var(--mv-text)}
.mv-ion-banner.is-error{border-left:2.5px solid var(--mv-danger);background:color-mix(in srgb,var(--mv-danger) 8%,transparent);color:color-mix(in srgb,var(--mv-danger) 76%,var(--mv-text))}
.mv-ion-banner.is-warn{border-left:2.5px solid #f0b84b;background:color-mix(in srgb,#f0b84b 8%,transparent);color:var(--mv-text)}
.mv-ion-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-top:2px}
.mv-ion-actions-left,.mv-ion-actions-right{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.mv-cta.mv-ion-submit{background:var(--mv-accent);border-color:var(--mv-accent);color:#fff;font-weight:500}
.mv-cta.mv-ion-submit:hover:not(:disabled){filter:brightness(1.06);background:var(--mv-accent);border-color:var(--mv-accent)}
.mv-cta.mv-ion-submit:disabled{opacity:.42}
.mv-places-3d-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:9px;border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 52%,transparent);font-size:11.5px;color:var(--mv-text)}
.mv-places-3d-meta{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden}
.mv-places-3d-meta span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-places-3d-dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--mv-dim)}
.mv-places-3d-dot.on{background:#3ddc97}
.mv-places-3d-btn{appearance:none;flex:none;padding:3px 9px;border-radius:7px;border:.5px solid color-mix(in srgb,var(--mv-accent) 45%,transparent);background:color-mix(in srgb,var(--mv-accent) 14%,transparent);color:var(--mv-accent);font:inherit;font-size:11px;font-weight:500;cursor:pointer;white-space:nowrap}
.mv-places-3d-btn:hover{background:color-mix(in srgb,var(--mv-accent) 22%,transparent);border-color:var(--mv-accent)}
.mv-provider-group-title{margin:8px 0 4px;font-size:11px;font-weight:600;color:var(--mv-dim);letter-spacing:.02em}
@media(max-width:480px){.mv-ion-grid{grid-template-columns:1fr}}
`
