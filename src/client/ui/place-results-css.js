export const PLACE_RESULTS_CSS = `
.mv-places ul{list-style:none;margin:0;padding:6px 0 0;border-top:.5px solid var(--mv-line);display:flex;flex-direction:column;gap:2px}
.mv-places-row{gap:2px;width:100%;text-align:left;padding:7px 8px;color:inherit;background:none;border:0;border-radius:var(--mv-r-md);font:inherit;cursor:pointer;overflow-wrap:anywhere;transition:background-color var(--mv-dur-1) var(--mv-ease);--mv-place-match:light-dark(#1d4ed8,#9fd7ff)}
.mv-places-row strong{font-size:var(--mv-fs-xl);font-weight:500;color:var(--mv-text)}
.mv-places-row mark{background:none;color:var(--mv-place-match);font-weight:700}
.mv-places-row:hover,.mv-places-row:focus-visible{background:var(--mv-lift)}
.mv-places-row[aria-current="location"]{background:var(--mv-lift);box-shadow:inset 2px 0 var(--mv-accent)}
.mv-place-related{display:flex;flex-wrap:wrap;gap:4px;padding:3px 8px 6px}
.mv-place-related .mv-places-query{display:flex;flex:1;min-width:0}
.mv-place-related .mv-place-related{padding:0}
.mv-places-row span{font-size:var(--mv-fs-md);color:var(--mv-dim)}
`
