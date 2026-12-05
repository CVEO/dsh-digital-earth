/**
 * ui/ion-css.js — refined styling for the Cesium ion connection & preset card.
 */

export const ION_CSS = `
.mv-ion-card{display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:var(--mv-r-lg);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 36%,var(--mv-glass-strong))}
.mv-ion-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:8px;border-bottom:.5px solid color-mix(in srgb,var(--mv-line) 75%,transparent)}
.mv-ion-title{display:flex;align-items:center;gap:8px;min-width:0;color:var(--mv-text)}
.mv-ion-title>svg{flex:none;color:var(--mv-accent)}
.mv-ion-title>span{display:flex;flex-direction:column;gap:1px;min-width:0}
.mv-ion-title b{font-size:var(--mv-fs-2xl);font-weight:600;line-height:1.3;color:var(--mv-text)}
.mv-ion-title em{font-style:normal;font-size:var(--mv-fs-md);color:var(--mv-dim);line-height:1.35}
.mv-ion-head-actions{display:flex;align-items:center;gap:4px;flex:none}
.mv-ion-close{appearance:none;border:0;background:transparent;color:var(--mv-dim);width:26px;height:26px;border-radius:var(--mv-r-sm);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-size:14px;line-height:1;transition:background var(--mv-dur-1),color var(--mv-dur-1)}
.mv-ion-close:hover{background:var(--mv-lift);color:var(--mv-text)}
.mv-ion-close:focus-visible{outline:2px solid var(--mv-ring);outline-offset:1px}
.mv-ion-fields{display:flex;flex-direction:column;gap:9px}
.mv-ion-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.mv-ion-presets{display:flex;flex-direction:column;gap:5px}
.mv-ion-presets-label{font-size:var(--mv-fs-sm);color:var(--mv-dim)}
.mv-ion-chip-row{display:flex;flex-wrap:wrap;gap:6px}
.mv-ion-chip{appearance:none;display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:var(--mv-r-md);border:.5px solid var(--mv-line);background:var(--mv-glass-strong);color:var(--mv-text);font:inherit;font-size:var(--mv-fs-lg);cursor:pointer;transition:border-color var(--mv-dur-2),background-color var(--mv-dur-2)}
.mv-ion-chip code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:var(--mv-fs-sm);color:var(--mv-dim)}
.mv-ion-chip:hover{border-color:var(--mv-accent);background:color-mix(in srgb,var(--mv-accent) 10%,var(--mv-glass-strong))}
.mv-ion-chip.is-active{border-color:var(--mv-accent);background:color-mix(in srgb,var(--mv-accent) 16%,var(--mv-glass-strong));font-weight:500}
.mv-ion-chip.is-active code{color:var(--mv-accent)}
.mv-ion-chip:focus-visible{outline:2px solid var(--mv-ring);outline-offset:1px}
.mv-ion-banner{margin:0;padding:8px 10px;border-radius:var(--mv-r-md);border:.5px solid var(--mv-line);background:color-mix(in srgb,var(--mv-lift) 55%,transparent);color:var(--mv-dim);font-size:var(--mv-fs-lg);line-height:1.5}
.mv-ion-banner.is-ok{border-left:2.5px solid var(--mv-ok);background:color-mix(in srgb,var(--mv-ok) 9%,transparent);color:var(--mv-text)}
.mv-ion-banner.is-busy{border-left:2.5px solid var(--mv-accent);background:color-mix(in srgb,var(--mv-accent) 9%,transparent);color:var(--mv-text)}
.mv-ion-banner.is-error{border-left:2.5px solid var(--mv-danger);background:color-mix(in srgb,var(--mv-danger) 8%,transparent);color:color-mix(in srgb,var(--mv-danger) 76%,var(--mv-text))}
.mv-ion-banner.is-warn{border-left:2.5px solid var(--mv-warn);background:color-mix(in srgb,var(--mv-warn) 8%,transparent);color:var(--mv-text)}
.mv-ion-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-top:2px}
.mv-ion-actions-left,.mv-ion-actions-right{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.mv-cta.mv-ion-submit{background:var(--mv-accent);border-color:var(--mv-accent);color:var(--mv-on-accent);font-weight:500}
.mv-cta.mv-ion-submit:hover:not(:disabled){filter:brightness(1.06);background:var(--mv-accent);border-color:var(--mv-accent)}
.mv-cta.mv-ion-submit:disabled{opacity:.42}
.mv-provider-group-title{margin:8px 0 4px;font-size:var(--mv-fs-md);font-weight:600;color:var(--mv-dim);letter-spacing:.02em}
@container (max-width:480px){.mv-ion-grid{grid-template-columns:1fr}}
`
