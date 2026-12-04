/** The same compact layout works in a desktop sidebar and on a touch screen. */
export const COMPACT_CSS = `
.mv-root{container:earth / inline-size;--mv-viewport-inset:0px}
/* Give unclassified controls the same base treatment as the resource dialogs.
   Low specificity preserves toolbar icons, semantic colors and segmented controls. */
:where(.mv-root) :where(button,input,select,textarea){font:inherit;color:inherit;box-sizing:border-box}
.mv-root :where(button:not([class]),select,input:not([type]),input:is([type=text],[type=number],[type=search],[type=url],[type=password]),textarea){
  min-width:0;max-width:100%;border:1px solid var(--mv-line);border-radius:8px;background:var(--mv-input);
  color:var(--mv-text);padding:6px 9px;line-height:1.35
}
.mv-root :where(button:not([class]),select){min-height:32px}
.mv-root :where(button:not([class])){cursor:pointer}
.mv-root :where(button:not([class])):hover:enabled{background:var(--mv-lift)}
.mv-root :where(button,input,select,textarea,summary):focus-visible{outline:2px solid var(--mv-accent);outline-offset:2px}
.mv-root :where(input[type=range],input[type=checkbox],input[type=radio]){accent-color:var(--mv-accent)}
.mv-root .mv-sel-actions-main{display:flex;align-items:center;gap:8px}
.mv-root .mv-sel-actions-main>button{min-height:32px;border-radius:8px;font-size:12px;font-weight:600}
.mv-root .mv-sel-actions-main>button:not([class]){background:var(--mv-input);border:1px solid var(--mv-line);padding:6px 10px}
@media(pointer:coarse){.mv-root :where(button:not([class]),select){min-height:40px}}
.mv-root:fullscreen{height:100dvh}
.mv-root .mv-modal{bottom:var(--mv-viewport-inset,0px)}
.mv-settings>.body{flex:1 1 auto}
.mv-dialog .body{min-height:0;overscroll-behavior:contain}
.mv-dialog>header,.mv-dialog>.footer,.mv-settings>.mv-tabs{flex:none}
.mv-settings-advanced{border-top:.5px solid var(--mv-line);padding-top:6px}
.mv-settings-advanced>summary{cursor:pointer;padding:4px 0;color:var(--mv-dim)}
.mv-settings-advanced[open]>.grid{margin-top:6px}
.mv-settings .mv-add-source{align-self:flex-start}
.mv-settings .mv-field{max-width:100%;overflow-wrap:anywhere}
.mv-toast{box-sizing:border-box;max-width:min(30rem,calc(100% - 24px));overflow-wrap:anywhere;word-break:normal;pointer-events:none}
.mv-toast :is(details,button){pointer-events:auto}
.mv-toast button,.mv-toast summary{cursor:pointer}
.mv-toast:focus-within{outline:1px solid var(--mv-accent)}
.mv-identify-preferences{position:absolute;bottom:44px;left:12px;z-index:8;max-width:calc(100% - 24px);border-radius:10px;padding:6px 10px}
.mv-identify-preferences summary,.mv-select summary{cursor:pointer}
.mv-select .mv-sel-actions-main{flex-wrap:wrap}
.mv-select .mv-sel-details-body label{padding-block:3px}
.mv-terrain-style{display:inline-flex;align-items:center;gap:4px}
.mv-places .mv-place-control{display:grid;grid-template-columns:minmax(5em,auto) minmax(0,1fr);align-items:center;gap:8px;color:var(--mv-dim)}
.mv-places .mv-place-control select{width:100%}
.mv-places .mv-region-filter,.mv-places .mv-place-pagination,.mv-places .mv-place-recovery{display:flex;align-items:center;flex-wrap:wrap;gap:8px;justify-content:space-between;color:var(--mv-dim)}
.mv-places li[role=option][aria-selected=true]{background:var(--mv-lift);outline:1px solid var(--mv-accent)}
.mv-places ul>li>.mv-place-link{margin:0 8px 6px}
.mv-places .mv-places-row:disabled{cursor:default}
@container earth (max-width:600px){
  .mv-terrain-style>span{display:none}
  .mv-terrain-style{min-width:32px;justify-content:center}
  .mv-root .mv-chrome,.mv-root.mv-docked .mv-chrome{box-sizing:border-box;left:8px;right:8px;width:auto;max-width:none}
  .mv-root .mv-chrome:has(.mv-dock:not(.is-collapsed)){
    top:auto;bottom:calc(var(--mv-viewport-inset,0px) + max(8px,env(safe-area-inset-bottom)));
    max-height:min(67%,calc(100% - var(--mv-viewport-inset,0px) - 12px));background:var(--mv-glass-strong)
  }
  .mv-root .mv-chrome .mv-right{max-height:none!important;min-height:0;width:100%!important}
  .mv-chrome .mv-top{flex:none}
  .mv-chrome .mv-menu-item,.mv-row-menu .mv-menu-item{white-space:normal}
  .mv-menu-item>.mv-menu-label{white-space:normal;overflow-wrap:anywhere}
  .mv-chrome .mv-right>.mv-resize-handle,.mv-chrome .mv-btn-label{display:none}
  .mv-root .mv-modal{box-sizing:border-box;padding:0;bottom:var(--mv-viewport-inset,0px);align-items:flex-end}
  .mv-root .mv-modal>.mv-dialog{box-sizing:border-box;width:100%;max-width:100%;max-height:100%;border-radius:16px 16px 0 0}
  .mv-root .mv-modal>.mv-settings{height:100%;border-radius:0}
  .mv-root .mv-modal .footer{padding-bottom:max(10px,env(safe-area-inset-bottom));flex-wrap:wrap}
  .mv-settings>.mv-tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));padding:4px 4px 0;gap:0}
  .mv-settings>.mv-tabs>.mv-tab{padding:6px 2px;overflow-wrap:anywhere}
  .mv-settings .mv-form .grid,.mv-dialog .mv-ion-grid{grid-template-columns:minmax(0,1fr)}
  .mv-settings .mv-src .badge{display:none}
  .mv-root .mv-select{box-sizing:border-box;bottom:calc(var(--mv-viewport-inset,0px) + max(8px,env(safe-area-inset-bottom)));max-height:min(68%,calc(100% - var(--mv-viewport-inset,0px) - 16px));overflow:auto}
  .mv-root:has(.mv-select) .mv-chrome:has(.mv-dock:not(.is-collapsed)){visibility:hidden;pointer-events:none}
  .mv-root .mv-toast{bottom:auto;top:max(8px,env(safe-area-inset-top));max-width:calc(100% - 32px)}
  .mv-root:has(.mv-chrome:not(:has(.mv-dock:not(.is-collapsed)))) .mv-toast{top:auto;bottom:calc(var(--mv-viewport-inset,0px) + max(40px,env(safe-area-inset-bottom)))}
  .mv-root .mv-places-source{flex-wrap:wrap}
  .mv-root .mv-places-source select{min-width:0}
}
@media(pointer:coarse){
  .mv-root :is(.mv-top .mv-btn,.mv-top-close,.mv-menu-item,.mv-tab,.mv-places-submit,.mv-places-row,.mv-icon-btn,.mv-place-link,.mv-seg button){min-height:44px}
  .mv-root :is(.mv-top .mv-btn,.mv-top-close,.mv-icon-btn){min-width:44px}
  .mv-root .mv-places input[type=search],.mv-root .mv-settings .mv-field :is(input,select){font-size:16px}
}
`
