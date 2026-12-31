/**
 * ui/theme-css.js — explicit light/dark override palettes and workspace
 * preference layout rules. Imported by ui/css.js to keep the root stylesheet
 * within its size budget.
 */

export const THEME_CSS = `
/* Explicit light/dark overrides must bypass host --dsw-alias-* tokens; otherwise a
   light host keeps feeding light values when the user picks dark (and vice versa). */
.mv-root[data-mv-scheme="dark"][data-mv-theme-override="true"]{--mv-bg:#0b1119;--mv-text:#edf5ff;--mv-dim:#a8b6c6;--mv-line:#ffffff26;--mv-line-strong:#3c4d63;--mv-lift:#ffffff14;--mv-input:#ffffff14;--mv-glass:color-mix(in srgb,#0e1620 88%,transparent);--mv-glass-strong:#0e1620;--mv-surface-hi:#17212f;--mv-accent:#79b6e8;--mv-danger:#f87171}
.mv-root[data-mv-scheme="light"][data-mv-theme-override="true"]{--mv-bg:#fff;--mv-text:#0f1115;--mv-dim:#5b6068;--mv-line:#0000001a;--mv-line-strong:#d0d4da;--mv-lift:#2631480f;--mv-input:#2631480f;--mv-glass:color-mix(in srgb,#fff 88%,transparent);--mv-glass-strong:#fff;--mv-surface-hi:#f8fafc;--mv-accent:#4176e6;--mv-danger:#d33b3b;--mv-shadow:0 8px 28px rgba(15,23,42,.18);--mv-shadow-lift:0 24px 64px rgba(15,23,42,.22)}
.mv-seg{display:flex;gap:2px;padding:3px;border:.5px solid var(--mv-line);border-radius:var(--mv-r-md);background:var(--mv-input)}
.mv-seg.compact{display:inline-flex;flex:none}
.mv-seg button{appearance:none;border:0;background:transparent;color:var(--mv-dim);font:inherit;font-size:var(--mv-fs-lg);font-weight:500;padding:5px 12px;border-radius:var(--mv-r-sm);cursor:pointer;flex:1;white-space:nowrap;transition:background-color var(--mv-dur-1),color var(--mv-dur-1),box-shadow var(--mv-dur-1)}
.mv-seg button:hover:not(.on):not(:disabled){color:var(--mv-text);background:color-mix(in srgb,var(--mv-lift) 65%,transparent)}
.mv-seg button.on{background:var(--mv-glass-strong);color:var(--mv-text);font-weight:600;box-shadow:0 1px 3px rgba(15,23,42,.14)}
.mv-root[data-mv-scheme="dark"] .mv-seg button.on{background:var(--mv-surface-hi);box-shadow:0 1px 3px rgba(0,0,0,.35)}
.mv-seg button:focus-visible,.mv-icon-btn:focus-visible{outline:2px solid var(--mv-ring);outline-offset:1px}
.mv-prefs{display:flex;flex-direction:column;gap:14px}
.mv-pref-group{display:flex;flex-direction:column;gap:8px}
.mv-pref-title{margin:0;font-size:var(--mv-fs-sm);font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--mv-dim)}
.mv-pref-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:10px 12px;border:.5px solid var(--mv-line);border-radius:var(--mv-r-md);background:color-mix(in srgb,var(--mv-bg) 55%,transparent)}
.mv-pref-row .text{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 220px}
.mv-pref-row .text b{font-size:var(--mv-fs-xl);font-weight:600;color:var(--mv-text)}
.mv-pref-row .text span{color:var(--mv-dim);font-size:var(--mv-fs-sm);line-height:1.5}
.mv-pref-row select{flex:none;min-width:160px;background:var(--mv-input);border:.5px solid var(--mv-line);color:var(--mv-text);border-radius:var(--mv-r-sm);padding:5px 8px;font:inherit;font-size:var(--mv-fs-lg);outline:none;cursor:pointer}
.mv-pref-row select:focus{border-color:var(--mv-accent)}
.mv-pref-row select option{color:var(--mv-text);background:var(--mv-glass-strong)}
.mv-toggle.is-disabled{opacity:.52;cursor:default}
`
