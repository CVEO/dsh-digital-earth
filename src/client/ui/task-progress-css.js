/**
 * ui/task-progress-css.js — long-task progress overlay styles (audit P0-5).
 *
 * One compressed rule per line, injected by ui/css.js next to the other domain
 * sub-sheets. The overlay is mounted *inside* `.mv-root` on purpose: every
 * `--mv-*` token and the global reduced-motion block are scoped there, so an
 * absolutely-positioned child inherits the host theme and loses its animation
 * for free. The cancel button keeps a 44 px touch target and the indeterminate
 * bar becomes a static 38 % fill when motion is reduced.
 */
export const TASK_PROGRESS_CSS = `
.mv-task-progress{box-sizing:border-box;position:absolute;left:50%;transform:translateX(-50%);bottom:calc(var(--mv-toast-bottom) + 3 * 46px + 8px + env(safe-area-inset-bottom,0px));z-index:var(--mv-z-toast);display:flex;flex-direction:column;gap:6px;width:min(360px,calc(100% - 24px));padding:10px 12px;border:.5px solid var(--mv-line);border-radius:var(--mv-r-lg);background:var(--mv-glass-strong);color:var(--mv-text);box-shadow:var(--mv-shadow-lift);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);pointer-events:auto;animation:mv-fade var(--mv-dur-3) var(--mv-ease-out)}
.mv-task-progress-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
.mv-task-progress-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--mv-fs-lg);font-weight:600;color:var(--mv-text)}
.mv-task-progress-stage{font-size:var(--mv-fs-xl);line-height:1.4;color:var(--mv-text);overflow-wrap:anywhere}
.mv-task-progress-track{position:relative;height:6px;border-radius:var(--mv-r-pill);background:var(--mv-input);overflow:hidden}
.mv-task-progress-bar{height:100%;width:0;border-radius:var(--mv-r-pill);background:var(--mv-accent);transition:width var(--mv-dur-2) var(--mv-ease-out)}
.mv-task-progress-bar.is-indet{width:38%;animation:mv-task-progress-slide 1.4s var(--mv-ease) infinite}
@keyframes mv-task-progress-slide{from{margin-left:-38%}to{margin-left:100%}}
.mv-task-progress-meta{font-size:var(--mv-fs-md);line-height:1.4;color:var(--mv-dim);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.mv-task-progress-meta[hidden]{display:none}
.mv-task-progress-cancel{flex:none;appearance:none;display:inline-flex;align-items:center;justify-content:center;min-block-size:var(--mv-h-touch);min-inline-size:var(--mv-h-touch);padding:0 12px;border:.5px solid var(--mv-line);border-radius:var(--mv-r-md);background:var(--mv-lift);color:var(--mv-text);font:inherit;font-size:var(--mv-fs-xl);cursor:pointer;transition:background var(--mv-dur-1) var(--mv-ease),border-color var(--mv-dur-1) var(--mv-ease),color var(--mv-dur-1) var(--mv-ease)}
.mv-task-progress-cancel:hover:not(:disabled){border-color:color-mix(in srgb,var(--mv-danger) 44%,var(--mv-line));background:color-mix(in srgb,var(--mv-danger) 10%,transparent);color:var(--mv-danger)}
.mv-task-progress-cancel:disabled{opacity:.5;cursor:not-allowed}
.mv-task-progress-cancel:focus-visible{outline:2px solid var(--mv-ring);outline-offset:2px}
@media (max-width:420px){.mv-task-progress{bottom:calc(var(--mv-viewport-inset,0px) + max(40px,env(safe-area-inset-bottom)) + 3 * 46px + 8px);padding:8px 10px}.mv-task-progress-meta{display:none}}
@media (prefers-reduced-motion:reduce){.mv-task-progress-bar.is-indet{width:38%;animation:none}}
@media (forced-colors:active){.mv-task-progress{border:1px solid CanvasText}.mv-task-progress-track{border:1px solid CanvasText}.mv-task-progress-bar{background:Highlight}}
`
