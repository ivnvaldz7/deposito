export const STAGING_STYLESHEET_PATH = '/__staging/banner.css'
export const STAGING_STYLESHEET = `
#staging-badge {
  position: fixed; bottom: max(.35rem, env(safe-area-inset-bottom)); right: .5rem;
  z-index: 2147483647; padding: .12rem .5rem; border: 1px solid #703900; border-radius: .3rem;
  background: #ffda80; color: #291600; font: 700 11px/1.3 system-ui, sans-serif;
  pointer-events: none;
}
@media print { #staging-badge { display: none } }
`

export function renderStagingIndex(html) {
  if (!html.includes('</head>') || !html.includes('</body>')) throw new Error('HTML de aplicación incompleto')
  return html
    .replace(/<title>([^<]*)<\/title>/, '<title>PRUEBAS · $1</title>')
    .replace('</head>', `<link rel="stylesheet" href="${STAGING_STYLESHEET_PATH}"></head>`)
    .replace('</body>', '<div id="staging-badge" aria-label="Entorno de pruebas">PRUEBAS</div></body>')
}
