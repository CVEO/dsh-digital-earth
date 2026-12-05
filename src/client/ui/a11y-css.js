/**
 * ui/a11y-css.js — CSS for the keyboard/modal accessibility remediation (v2.2).
 *
 * Additive on purpose: `ui/css.js` stays the single base template and the lead
 * appends one import + one interpolation there. Everything below is either a
 * visible-only-when-needed affordance (focus ring, live region) or a fix that
 * no pointer user notices.
 *
 *  - E6: the profile chart is now a tab stop, so it needs a visible focus ring
 *        and must hand horizontal drags to the readout instead of panning.
 *  - E4: roving menu items need a focus ring that does not shift the row.
 *  - B1: the profile bar wraps rather than clipping its 清除 action, keeps every
 *        button reachable at narrow widths, gives them touch height and puts the
 *        destructive action first (visual order only, DOM order untouched).
 *  - B2: the chart dialog renders inside the analysis card (this plugin has no
 *        react-dom, so no portal exists), therefore it is fixed-positioned and
 *        viewport-sized, and the ancestors that would clip it are neutralised
 *        while it is open: `.mv-chrome` uses backdrop-filter, `.mv-chrome.is-hidden`
 *        a translateY transform, and `.mv-analysis`/`.mv-card` clip overflow.
 */
export const A11Y_CSS = `
.mv-analysis .chart{touch-action:pan-y;cursor:crosshair}
.mv-analysis .chart:focus{outline:none}
.mv-analysis .chart:focus-visible{outline:2px solid var(--mv-ring);outline-offset:2px;border-radius:6px}
.mv-menu-panel [role="menuitem"]:focus-visible,.mv-menu-panel [role="menuitemcheckbox"]:focus-visible,.mv-menu-panel [role="menuitemradio"]:focus-visible{outline:2px solid var(--mv-ring);outline-offset:-2px;border-radius:var(--mv-r-sm,8px)}
.mv-profile-bar{flex-wrap:wrap;max-width:min(100%,540px)}
.mv-profile-bar .mv-measure-actions{flex-wrap:wrap;justify-content:flex-end;gap:6px}
.mv-profile-bar .mv-measure-actions .mv-measure-end{min-height:var(--mv-h-touch,44px)}
.mv-profile-bar .mv-measure-actions .mv-measure-end.danger{order:-1}
.mv-modal.mv-chart-modal{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:12px;z-index:var(--mv-z-modal-top,101)}
.mv-chart-modal .mv-chart-dialog{position:relative;width:min(100%,calc(100vw - 24px));max-width:min(100%,calc(100vw - 24px));max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);overflow:auto}
.mv-chart-modal .mv-chart-body img{max-width:100%;height:auto;max-height:calc(100vh - 176px);max-height:calc(100dvh - 176px)}
.mv-chart-modal .mv-chart-dialog .mv-icon-btn{min-width:var(--mv-h-touch,44px);min-height:var(--mv-h-touch,44px)}
.mv-dialog[role="dialog"]{max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);overflow:auto}
.mv-chrome:has(.mv-chart-modal),.mv-chrome.is-hidden:has(.mv-chart-modal),.mv-card:has(.mv-chart-modal),.mv-analysis:has(.mv-chart-modal),.mv-right:has(.mv-chart-modal),.mv-floating:has(.mv-chart-modal){backdrop-filter:none!important;filter:none!important;transform:none!important}
.mv-card:has(.mv-chart-modal),.mv-analysis:has(.mv-chart-modal),.mv-right:has(.mv-chart-modal),.mv-floating:has(.mv-chart-modal){overflow:visible!important}
/* B2 without :has(): the shared modal hook mirrors "a dialog is open" onto the
   panel root as data-mv-modal-open, so every dialog (not just the chart) gets the
   same neutralisation on engines without :has(). */
.mv-root[data-mv-modal-open] :is(.mv-chrome,.mv-chrome.is-hidden,.mv-card,.mv-analysis,.mv-right,.mv-floating){backdrop-filter:none!important;filter:none!important;transform:none!important}
.mv-root[data-mv-modal-open] :is(.mv-card,.mv-analysis,.mv-right,.mv-floating){overflow:visible!important}
/* C3: the in-flight provider banner is its own status line, not a borrowed
   measurement pill with an inline offset. */
.mv-busy-line{position:absolute;left:50%;transform:translateX(-50%);bottom:calc(var(--mv-h-touch,44px) + 6px);z-index:var(--mv-z-panel);max-width:calc(100% - 24px);padding:6px 12px;border:.5px solid var(--mv-line);border-radius:var(--mv-r-pill);background:var(--mv-glass-strong);color:var(--mv-text);font-size:var(--mv-fs-xl);box-shadow:var(--mv-shadow)}
`
