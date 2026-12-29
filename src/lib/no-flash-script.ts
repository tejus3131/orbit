// The pre-paint script (theme, the left pane, priority colours, the installed app's title bar) Document.tsx inlines into <head>. It lives in
// its own constant-only module so the CSP (src/server/security-headers.ts)
// can hash the exact bytes the document ships — edit it here and the
// script-src hash follows automatically. No imports: Document.tsx must not
// pull app code into the shell.
export const NO_FLASH_SCRIPT = `try{var m=document.cookie.match(/(?:^|; )ob_theme=(system|light|dark)/);var t=m?m[1]:'system';var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light';document.querySelector('meta[name=theme-color]').content=d?'#0a0a09':'#fefefd';}catch(e){}try{var r=document.documentElement;if(localStorage.getItem('orb-left-hidden')==='1')r.setAttribute('data-left','hidden');if(localStorage.getItem('orb-priority-colors')==='1')r.setAttribute('data-priority-colors','');if(localStorage.getItem('orb-system-cursor')==='1')r.setAttribute('data-system-cursor','');}catch(e){}`;
