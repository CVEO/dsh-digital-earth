export const PLACE_RESULTS_CSS = `
.mv-places ul{list-style:none;margin:0;padding:6px 0 0;border-top:.5px solid var(--mv-line);display:flex;flex-direction:column;gap:2px}
.mv-places-row{gap:2px;width:100%;min-height:var(--mv-h-touch);text-align:left;padding:7px 8px;color:inherit;background:none;border:0;border-radius:var(--mv-r-md);font:inherit;cursor:pointer;overflow-wrap:anywhere;transition:background-color var(--mv-dur-1) var(--mv-ease);--mv-place-match:light-dark(#1d4ed8,#9fd7ff)}
.mv-places-row strong{font-size:var(--mv-fs-xl);font-weight:500;color:var(--mv-text)}
.mv-places-row mark{background:none;color:var(--mv-place-match);font-weight:700}
.mv-places-row:hover,.mv-places-row:focus-visible{background:var(--mv-lift)}
.mv-places-row[aria-current="location"]{background:var(--mv-lift);box-shadow:inset 2px 0 var(--mv-accent)}
.mv-place-related{display:flex;flex-wrap:wrap;gap:4px;padding:3px 8px 6px}
.mv-nearby{flex:1 0 100%;display:grid;gap:6px}
.mv-nearby .mv-places-row{padding:4px 6px}
.mv-nearby-entry{display:flex;align-items:center;gap:4px}
.mv-nearby-entry .mv-places-row{min-width:0;flex:1}
.mv-nearby-legend{font-size:var(--mv-fs-md);color:var(--mv-text)}
.mv-nearby-legend span{display:inline-flex;align-items:center;gap:4px;padding:2px 4px}
.mv-nearby-legend i{width:9px;height:9px;border-radius:50%}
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
@media(pointer:coarse){.mv-place-chip{min-height:var(--mv-h-touch)}}
`
