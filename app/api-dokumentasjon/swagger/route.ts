// Interaktiv API-dokumentasjon (Swagger UI) for Restoq API v1. Spesifikasjonen ligger i public/openapi.yaml.
// Filene ligger i pakken swagger-ui-dist og serveres av ./[fil]/route.ts (ingen CDN).
const UI = "/api-dokumentasjon/swagger";

const html = `<!doctype html>
<html lang="nb">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Swagger – Restoq API v1</title>
<link rel="icon" href="/icon.svg">
<link rel="stylesheet" href="${UI}/swagger-ui.css">
<style>
  body { margin: 0; background: #F3F2EF; font-family: system-ui, sans-serif; }
  .rq-top { background: #141A18; color: #F3F2EF; padding: 14px 24px; display: flex; gap: 18px; align-items: center; flex-wrap: wrap; }
  .rq-top b { font-size: 18px; letter-spacing: .2px; }
  .rq-top b span { color: #D2372B; }
  .rq-top a { color: #F3F2EF; opacity: .85; text-decoration: none; font-size: 14px; }
  .rq-top a:hover { opacity: 1; text-decoration: underline; }
  .swagger-ui .topbar { display: none; }
  .swagger-ui .info .title small.version-stamp { background: #D2372B; }
  .swagger-ui .btn.authorize { color: #141A18; border-color: #141A18; }
  .swagger-ui .btn.authorize svg { fill: #141A18; }
  #ui { background: #fff; }
</style>
</head>
<body>
<div class="rq-top">
  <b>restoq<span>.</span> API v1</b>
  <a href="/api-dokumentasjon">Veiledning</a>
  <a href="/openapi.yaml" download>Last ned OpenAPI (YAML)</a>
  <a href="/">restoq.no</a>
</div>
<div id="ui"></div>
<script src="${UI}/swagger-ui-bundle.js"></script>
<script>
  window.ui = SwaggerUIBundle({
    url: "/openapi.yaml",
    dom_id: "#ui",
    deepLinking: true,
    docExpansion: "list",
    defaultModelsExpandDepth: 0,
    persistAuthorization: false,
    tryItOutEnabled: false
  });
</script>
</body>
</html>`;

export function GET() {
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
