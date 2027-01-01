/** Colours come from the host's variables where it has them, as Audiobus's own panels do */
export const STYLE = `
.audiobus-timeline{--ag-surface:var(--col-surface-sunken,#151517);--ag-surface-muted:var(--col-surface-raised,var(--col-surface-sunken,#222226));--ag-text:var(--col-fg,var(--col-text,#eee));--ag-text-muted:var(--col-muted,#aaa);--ag-border:var(--col-line,#444);--ag-control-border:var(--col-line-strong,#888);--ag-track:var(--col-surface-sunken,#333);--ag-accent:var(--col-accent,#f2a33a);--ag-accent-soft:var(--col-accent-soft,color-mix(in oklch,var(--ag-accent) 16%,transparent));--ag-on-accent:var(--col-on-accent,#000);--ag-font-body:var(--font-ui,inherit);--ag-font-heading:var(--font-ui,inherit);--ag-radius-control:var(--radius-sm,6px);--ag-focus-width:var(--focus-ring-width,2px);--ag-focus-offset:var(--focus-ring-offset,2px);container:audiobus-timeline/inline-size;display:block;inline-size:100%;min-inline-size:0;box-sizing:border-box;color:var(--ag-text);font-family:var(--ag-font-body);font-size:var(--text-sm,.8125rem)}
.audiobus-timeline *{box-sizing:border-box}
.audiobus-timeline[data-dragging]{outline:2px dashed var(--ag-accent);outline-offset:4px}
.audiobus-timeline .sr-only{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.audiobus-timeline .at-stack{--at-head:17rem;--at-ruler:50px;display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem}
.audiobus-timeline [hidden]{display:none!important}
.audiobus-timeline .at-bar{display:flex;flex-wrap:wrap;gap:.5rem .75rem;align-items:center}
.audiobus-timeline :is(.at-export,.at-tools,.at-transport){align-items:end}
.audiobus-timeline .at-transport .at-place{line-height:44px}
.audiobus-timeline .at-bar ag-select{inline-size:min(100%,15rem)}
.audiobus-timeline .at-tools ag-select{inline-size:9rem}
.audiobus-timeline .at-bar ag-switch{inline-size:auto}
.audiobus-timeline .at-bar .switch-label{display:flex;gap:.5rem;align-items:center;min-block-size:44px}
.audiobus-timeline .at-title{margin:0;font-size:var(--text-md,1rem);font-weight:650;overflow-wrap:anywhere}
.audiobus-timeline .at-about,.audiobus-timeline .at-status{margin:0;color:var(--ag-text-muted)}
.audiobus-timeline .at-status{min-block-size:1.5em}
.audiobus-timeline .at-place{font-variant-numeric:tabular-nums;min-inline-size:10rem}
.audiobus-timeline button.at-button{min-block-size:44px;min-inline-size:44px;padding:.35rem .85rem;border:1px solid var(--ag-control-border);border-radius:var(--ag-radius-control);background:var(--ag-surface-muted);color:var(--ag-text);font:inherit;font-weight:600;cursor:pointer}
.audiobus-timeline button.at-button:hover{border-color:var(--ag-accent)}
.audiobus-timeline button.at-button:disabled{opacity:.5;cursor:default}
.audiobus-timeline button.at-main{background:var(--ag-accent);color:var(--ag-on-accent);border-color:transparent;min-inline-size:5.5rem}
.audiobus-timeline :is(button,[role=slider],.at-scroll,summary):focus-visible{outline:var(--ag-focus-width) solid var(--ag-accent);outline-offset:var(--ag-focus-offset)}
.audiobus-timeline .at-name:focus-visible{outline-offset:-3px}
.audiobus-timeline .at-overview{touch-action:none;block-size:44px;border:1px solid var(--ag-border);border-radius:var(--ag-radius-control);background:var(--ag-surface);overflow:hidden;cursor:pointer}
.audiobus-timeline .at-overview canvas{display:block;pointer-events:none}
.audiobus-timeline .at-scroll{position:relative;overflow:auto;min-block-size:12rem;max-block-size:min(44rem,70vh);border:1px solid var(--ag-border);border-radius:var(--ag-radius-control);background:var(--ag-surface);overscroll-behavior:contain}
.audiobus-timeline .at-space{position:relative;overflow:clip}
.audiobus-timeline .at-corner{position:sticky;inset-block-start:0;inset-inline-start:0;z-index:3;display:flex;align-items:end;inline-size:var(--at-head);block-size:var(--at-ruler);margin-block-end:calc(var(--at-ruler)*-1);padding:.35rem .6rem;border-inline-end:1px solid var(--ag-border);border-block-end:1px solid var(--ag-border);background:var(--ag-surface);color:var(--ag-text-muted)}
.audiobus-timeline .at-side{position:sticky;inset-inline-start:0;z-index:2;inline-size:var(--at-head);block-size:0}
.audiobus-timeline .at-heads{position:absolute;inset-block-start:var(--at-ruler);inset-inline:0;margin:0;padding:0;list-style:none;border-inline-end:1px solid var(--ag-border);background:var(--ag-surface)}
.audiobus-timeline .at-head{display:flex;align-items:center;gap:2px;position:relative;padding-inline-end:.6rem;border-block-end:1px solid var(--ag-border);border-inline-start:4px solid var(--color)}
.audiobus-timeline .at-head[data-silent] .at-name{color:var(--ag-text-muted)}
.audiobus-timeline .at-head[data-selected]{background:var(--ag-accent-soft)}
.audiobus-timeline .at-head ag-toggle{flex:none}
.audiobus-timeline .at-head ag-toggle button{inline-size:44px;padding-inline:0}
.audiobus-timeline .at-name{flex:1;min-inline-size:0;block-size:100%;padding-inline:.5rem .25rem;border:0;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer}
.audiobus-timeline :is(.at-name b,.at-name small){display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.audiobus-timeline .at-name small{color:var(--ag-text-muted)}
.audiobus-timeline .at-view{position:sticky;inset-block-start:0;inset-inline-start:0;display:block;touch-action:pan-x pan-y;user-select:none}
.audiobus-timeline .at-playhead{position:absolute;inset-block:0;inset-inline-start:0;z-index:1;inline-size:2px;background:var(--ag-accent);pointer-events:none}
.audiobus-timeline .at-swatch{display:none;background:var(--ag-accent)}
.audiobus-timeline .at-lane-head{padding-inline:1.5rem .5rem;border-inline-start-color:color-mix(in srgb,var(--color,var(--ag-accent)) 45%,transparent);color:var(--ag-text-muted)}
.audiobus-timeline .at-heading{margin:0;font-size:inherit;font-weight:650;overflow-wrap:anywhere}
.audiobus-timeline .at-zoom{gap:.25rem}
.audiobus-timeline .at-inspector{display:grid;gap:.5rem;padding:.75rem;border:1px solid var(--ag-border);border-radius:var(--ag-radius-control)}
.audiobus-timeline .at-fields,.audiobus-timeline .at-channels{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr));gap:.5rem 1.25rem;align-items:end}
.audiobus-timeline .at-mixer summary{cursor:pointer;min-block-size:44px;align-content:center;font-weight:650}
.audiobus-timeline .at-channels{gap:.75rem;margin-block-end:.75rem;max-block-size:32rem;overflow:auto}
.audiobus-timeline .at-channel{position:relative;display:grid;gap:.35rem;padding:.6rem .6rem .6rem 1rem;border:1px solid var(--ag-border);border-inline-start:4px solid var(--color);border-radius:var(--ag-radius-control)}
.audiobus-timeline .at-channel[data-silent] .at-heading{color:var(--ag-text-muted)}
.audiobus-timeline .at-meter{position:absolute;inset-block:3px;inset-inline-end:2px;inline-size:4px;border-radius:2px;background:var(--ag-track);overflow:hidden;pointer-events:none}
.audiobus-timeline .at-meter i{display:block;block-size:100%;background:var(--color,var(--ag-accent));transform:scaleY(var(--level,0));transform-origin:bottom}
.audiobus-timeline .at-meter i[data-hot]{background:#e5484d}
.audiobus-timeline .at-channel .at-meter{inset-inline:2px auto}
.audiobus-timeline .at-help{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr));gap:1rem 2rem;padding-block:.5rem}
.audiobus-timeline .at-help dl{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:.35rem 1rem;margin:.5rem 0 0}
.audiobus-timeline .at-help dd{margin:0;color:var(--ag-text-muted)}
.audiobus-timeline .at-notes ul{margin:.5rem 0 0;padding-inline-start:1.25rem;max-block-size:12rem;overflow:auto}
.audiobus-timeline .at-notes li{overflow-wrap:anywhere}
.audiobus-timeline .at-notes summary{cursor:pointer;min-block-size:24px}
@container audiobus-timeline (max-width:36rem){.audiobus-timeline .at-stack{--at-head:12.5rem}}
`
