# Boardly

[![QA](https://github.com/pajaro5/boardly/actions/workflows/qa.yml/badge.svg)](https://github.com/pajaro5/boardly/actions/workflows/qa.yml)
[![CodeQL](https://github.com/pajaro5/boardly/actions/workflows/codeql.yml/badge.svg)](https://github.com/pajaro5/boardly/actions/workflows/codeql.yml)

Una app sencilla de **Kanban para gestionar proyectos**, con el look & feel de la vista Kanban de **monday.com** y el tablero de referencia *ABC February Catering*.

**Stack:** Node.js + Express · SQLite (better-sqlite3) · Tailwind CSS v4 · Alpine.js · esbuild.
Todo corre en local, sin CDN ni servicios externos: fuentes, iconos, avatares y JS están vendoreados en el proyecto.

![Vista Kanban de Boardly](screenshots/01-kanban-1600.png)

## Lo que puedes hacer

- **Tablero Kanban agrupado** como en la referencia: grupos *Feb Week 1* / *Feb Week 2* con barra de distribución de colores, y carriles de estado *Gathering ingredients*, *Baking*, *Packing*, *Delivered*, *Stuck*.
- **Arrastrar y soltar** tarjetas entre carriles y grupos para cambiar su estado, grupo o prioridad. Los cambios se guardan en SQLite al instante.
- **Reordenar tarjetas**: arrastra una tarjeta y suéltala en la mitad superior/inferior de otra para insertarla antes o después (en el mismo carril o en otro). Si la sueltas sobre el fondo de un carril, se mueve al final. El orden se guarda en SQLite y sobrevive recargas; si hay un **Sort** activo, al reordenar pasa automáticamente a *Default* para que veas tu orden manual.
- **Crear, editar y eliminar items**: nombre, grupo, estado, prioridad, cantidad, fecha de entrega, responsables y notas. También puedes añadir un item desde el botón **+ Add item** de cada carril (se precarga el grupo/estado/prioridad de ese carril).
- **Vistas**: *Main Table*, *Dashboard*, *Group By Status*, *Grouped by Date* y *Kanban*. Todas usan los mismos datos y respetan la búsqueda y los filtros.
- **Buscar, filtrar y ordenar**: búsqueda de texto, filtro por persona, estado, prioridad y grupo; orden por nombre, fecha de entrega, prioridad o posición.
- **Widget settings**: elige qué campo define las columnas (*Status* o *Priority*), activa/desactiva **Divide by** y divide por *Group*, *Status* o *Priority*. Los ajustes se guardan por tablero.
- **Proyectos (tableros)**: crea, renombra, cambia el icono, cambia entre proyectos y borra tableros. Los nuevos empiezan con dos fases y cinco columnas por defecto, que puedes personalizar.
- **Fases y columnas personalizables**: crea, renombra, recolorea, reordena y elimina **fases** (grupos/swimlanes) y **columnas** (estados/carriles) desde **Phases & columns**. Al eliminar una fase/columna con items, se mueven a la primera restante (la app te dice cuántos y adónde). Las prioridades siguen siendo fijas (High/Medium/Low).
- **Equipo**: invita personas, **edita su nombre y rol**, elimínalas (con confirmación y sin perder los items) y asígnalas a los items. El usuario actual ("You") se puede renombrar pero no eliminar.
- **Dashboard** con KPIs, distribución por estado, carga por persona y próximas fechas de entrega.
- **Exportar CSV** de los items visibles (respeta búsqueda/filtros/orden).
- **Compartir con deep link**: el botón de compartir copia la URL con `#board-<id>` del tablero activo; al abrirla se carga ese mismo proyecto (el hash tiene prioridad sobre el último tablero guardado).
- **Notas y actividad**: el icono de nota de cada tarjeta abre el editor en **Notes**; el icono de actividad lo abre en **Activity** (creado / última actualización). El acordeón **Kanban** del panel de ajustes se puede plegar y desplegar, y el logo vuelve al inicio.
- **Reset de datos demo** desde el menú `⋯` o desde la barra lateral.
- **Rate limiting**: todas las rutas (API, estáticos y fallback SPA) tienen un presupuesto global de 1000 peticiones/minuto por IP; al superarlo responden `429` JSON con cabeceras `RateLimit`. Configurable con `createApp({ rateLimitMax })`.
- **Responsive**: en móvil la barra de configuración se convierte en un drawer y los carriles se desplazan horizontalmente.
- **Accesible**: foco visible, etiquetas en botones de icono, cierre con `Esc`, modales con `role="dialog"`, respeto por `prefers-reduced-motion`.

![Dashboard](screenshots/07-dashboard.png)

Más capturas en [`screenshots/`](screenshots/): [ajustes del widget](screenshots/11-widget-settings-dropdown.png) · [editor de item](screenshots/12-item-editor-modal.png) · [selector de tableros](screenshots/13-board-switcher.png) · [drawer móvil](screenshots/14-mobile-widget-drawer.png) · [nuevo item en móvil](screenshots/15-mobile-new-item.png) · [tablero Spring Product Launch](screenshots/16-spring-board.png) · [gestión de equipo](screenshots/17-team-modal.png) · [edición inline](screenshots/18-team-edit-inline.png) · [confirmar eliminación](screenshots/19-remove-teammate-confirm.png) · [actividad del item](screenshots/20-item-activity.png) · [fases y columnas](screenshots/21-structure-modal.png) · [editar fase/columna](screenshots/22-structure-edit.png) · [confirmar borrado de columna](screenshots/23-structure-delete-confirm.png) · [fases y columnas en móvil](screenshots/24-structure-mobile.png) · [error de nombre duplicado](screenshots/25-structure-duplicate-error.png) · [modal con muchas fases/columnas](screenshots/26-structure-tall-modal.png) · [tablet 768](screenshots/27-structure-tablet-768.png) · [tablero tras los cambios](screenshots/28-board-after-structure-changes.png) · [indicador de reordenar](screenshots/29-reorder-drop-indicator.png) · [drop sobre el fondo del carril](screenshots/30-reorder-drop-on-lane.png) · [indicador en móvil](screenshots/31-reorder-mobile-indicator.png).

### Datos de ejemplo

| Tablero | Grupos | Estados | Items |
| --- | --- | --- | --- |
| **ABC February Catering** 🧁 (por defecto) | Feb Week 1 (azul), Feb Week 2 (verde) | Gathering ingredients, Baking, Packing, Delivered, Stuck | 11 |
| **Spring Product Launch** 🚀 | Sprint 1, Sprint 2 | Not started, In progress, In review, Done, Stuck | 8 |

Personas: Ruby Lancaster, Miles Whitaker, Grace Holloway, Finn Wallace, Nora Winslow y Alex Morgan (usuario actual). Las fechas de entrega son de febrero/marzo de 2027 para que el tablero de ejemplo siga siendo útil.

### Cómo crear y editar fases y columnas

![Fases y columnas](screenshots/21-structure-modal.png)

1. Abre **Phases & columns** desde el menú del nombre del tablero (arriba a la izquierda) o desde la tarjeta **Phases & columns** de la barra lateral de ajustes.
2. **Fases** (columna izquierda) = los grupos/swimlanes (*Phase 1*, *Phase 2*...). Escribe un nombre, elige un color y pulsa **Add phase**; usa el lápiz para renombrar/recolorear, las flechas para reordenar y la papelera para eliminar.
3. **Columns** (columna derecha) = los estados/carriles (*Not started*, *In progress*, *In review*, *Done*, *Stuck*...). Funciona igual: añade, edita, reordena o elimina.
4. Si eliminas una fase o columna que tiene items, la app pide confirmación indicando cuántos items se moverán y a cuál; se mueven a la primera fase/columna restante y **no se pierde ningún item**. No se puede borrar la última fase ni la última columna.
5. Pulsa **Done**. El tablero, las vistas Table/Dashboard y los selects de **Kanban Column** / **Divide by** se actualizan al instante.

Las **prioridades** (High/Medium/Low) son fijas; las columnas del Kanban pueden ser *Status* (tus columnas personalizadas) o *Priority*. Los nombres de fases/columnas son únicos por tablero y tipo (máx. 60 caracteres); los colores se eligen de la paleta de 10.

### Cómo reordenar tarjetas

![Reordenar tarjetas](screenshots/29-reorder-drop-indicator.png)

1. En la vista **Kanban**, arrastra una tarjeta por su cuerpo (el título y los iconos siguen siendo clicables).
2. Suéltala en la **mitad superior** o **inferior** de otra tarjeta: verás una barra azul con un punto indicando si quedará **antes** o **después**. Funciona dentro del mismo carril y también al mover a otro carril/fase.
3. Si la sueltas sobre el **fondo del carril** (fuera de una tarjeta), se mueve al final de ese carril. Si la sueltas en un carril distinto, se añade al final.
4. El orden se guarda en SQLite y se mantiene al recargar. Si tenías un **Sort** activo, al reordenar manualmente pasa a *Default* para que el orden elegido sea visible.
5. En pantallas táctiles el drag & drop HTML5 puede no estar disponible; el resto de acciones siguen funcionando.

### Cómo editar colaboradores

1. Pulsa **Invite / N** en la esquina superior derecha para abrir **Team & invites**.
2. En la fila de cada persona, pulsa el **lápiz** para editar su **nombre y rol** en línea; **Save** guarda y **Cancel** descarta. Los cambios se ven al instante en el equipo, en las tarjetas y en los filtros.
3. Pulsa la **papelera** para eliminar a alguien. Se pide confirmación y se indica de cuántos items se le va a desasignar; los items se conservan. La persona **You** (usuario actual) se puede renombrar, pero no eliminar.
4. Para invitar a alguien nuevo, usa el formulario **Invite someone new** y pulsa **Invite teammate**.
5. Para asignar o desasignar a alguien de una tarea, abre la tarjeta y usa **Assigned to**; para filtrar por persona, usa **Person** en la barra de herramientas.

## Cómo ejecutarla

Requisitos: **Node.js 22+** (probado con Node 24; `better-sqlite3` 13 requiere Node 22 o superior) y, opcionalmente, pnpm. Si no tienes pnpm, usa `npm`.

```bash
# 1. Instalar dependencias
pnpm install          # o: npm install

# 2. Compilar Tailwind + Alpine (genera public/styles.css y public/app.js)
pnpm build            # o: npm run build

# 3. Arrancar el servidor
pnpm start            # o: npm start
```

Abre **http://127.0.0.1:3000**.

> Los assets compilados (`public/styles.css`, `public/app.js`) se incluyen en el repo, así que `pnpm start` funciona directamente tras instalar dependencias; `pnpm build` solo es necesario si tocas `src/client/**` o `src/styles.css`.

### Variables de entorno

| Variable | Default | Uso |
| --- | --- | --- |
| `PORT` | `3000` | Puerto HTTP. |
| `HOST` | `127.0.0.1` | Interfaz de escucha. |
| `DATABASE_PATH` | `data/boardly.db` | Ruta del archivo SQLite. Usa `:memory:` para una base efímera. |

La base de datos se crea y se siembra automáticamente la primera vez. Los datos quedan en `data/boardly.db` (ignorado por git). Si quieres empezar de cero, usa **Reset demo data** en la app o borra el archivo.

## Tests

```bash
pnpm test          # API + SQLite (38) + lógica Alpine (44)  -> 82 tests, base en memoria
pnpm test:api      # solo API/SQLite  -> tests/api.test.js
pnpm test:client   # solo lógica cliente -> src/client/__tests__/app.test.mjs
pnpm test:e2e      # Navegador real (Playwright + Chrome del sistema) -> tests/e2e.mjs (27 checks)
pnpm screenshot    # Capturas de QA en screenshots/
```

- `pnpm test` levanta la app Express con una base SQLite en memoria y cubre CRUD de items/tableros, validaciones, reglas de settings, reset, rate limiting (429), etc. No toca `data/boardly.db`. La suite de cliente (`test:client`) bundlea `src/client/app.js` con esbuild y Alpine/DOM simulados para probar filtros, `laneRows`, `tableGroups`, dashboard, DnD, validaciones, CSV y flujos de estado.
- `pnpm test:e2e` arranca un servidor desechable en el puerto 4392, recorre la UI real (crear/editar/mover items, arrastrar, cambiar settings, vistas, invitar, crear/renombrar/borrar tablero, reset, móvil) y comprueba que no haya errores de consola. Necesita Chrome o Edge instalado; si está en una ruta distinta, define `CHROME_PATH` (también `E2E_PORT` si el 4392 está ocupado). Los fallos guardan una captura en `test-results/e2e-failure.png`.
- `pnpm screenshot` levanta un servidor con base en memoria y guarda las capturas en `screenshots/`; acepta `--only kanban,table,dashboard,states,mobile`, `--out <carpeta>`, `--url <url>` y `--port <puerto>`.

## QA en GitHub

El repo está conectado a GitHub Actions y a CodeQL. En cada push/PR a `main` (o con `workflow_dispatch`) se ejecuta:

| Workflow | Qué hace |
| --- | --- |
| **QA** · [`.github/workflows/qa.yml`](.github/workflows/qa.yml) | Job `unit`: instala con `pnpm`, compila, comprueba que los assets generados en `public/` coincidan con una build limpia, corre los 82 tests y ejecuta `pnpm audit --audit-level high`. Job `e2e`: instala, compila, corre los 27 checks en Chrome y captura las pantallas; sube `screenshots/` y `test-results/` como artifact `boardly-qa-artifacts` (7 días). |
| **CodeQL** · [`.github/workflows/codeql.yml`](.github/workflows/codeql.yml) | Análisis estático de JavaScript/TypeScript; publica resultados en **Security → Code scanning alerts**. |

- Runs de QA: https://github.com/pajaro5/boardly/actions/workflows/qa.yml
- CodeQL: https://github.com/pajaro5/boardly/actions/workflows/codeql.yml
- Alertas de seguridad: https://github.com/pajaro5/boardly/security

Para que el job `e2e` sea reproducible en runners Linux, los scripts de Playwright añaden `--no-sandbox --disable-dev-shm-usage` cuando `CI=true` y usan el Chrome del sistema (`/usr/bin/google-chrome`, `/usr/bin/chromium`, etc.).

> El rate limiting global se añadió a raíz de la primera corrida de CodeQL (`js/missing-rate-limiting` en rutas con acceso a base de datos/sistema de archivos). Se usa `express-rate-limit` con 1000 peticiones/minuto por IP por defecto; los tests de API pasan un `rateLimitMax` bajo para verificar el `429` y las cabeceras `RateLimit`.

## Estructura del proyecto

```
server.js                 Express + static + arranque; exporta createApp()
src/server/
  db.js                   Esquema SQLite, migraciones/creación, reset
  seed.js                 Datos demo deterministas (2 tableros, 6 personas, 19 items)
  people.js               Helpers de personas/iniciales/colores
  app.js                  Rutas REST /api, validación y estáticos
src/client/
  api.js                  Cliente fetch con errores legibles
  app.js                  Componente Alpine `app`: estado, getters, acciones, DnD
  __tests__/app.test.mjs  Tests de lógica del cliente (node:test + esbuild)
src/styles.css            Tailwind v4 + sistema de diseño monday.com-inspired
public/
  index.html              Markup semántico con directivas Alpine
  app.js / styles.css     Bundles generados por `pnpm build`
  assets/                 Logo, favicon, avatares
  fonts/                  Figtree variable (woff2 local)
scripts/
  build.mjs               Tailwind CLI + esbuild
  screenshot.mjs          Capturas con Chrome headless
tests/
  api.test.js             Tests de API + SQLite (38 tests)
  e2e.mjs                 Flujo completo de UI con Playwright (27 checks)
docs/CONTRACT.md          Contrato de API, datos y estado/acciones Alpine
.github/workflows/        QA (Actions) y CodeQL (code scanning)
pnpm-workspace.yaml       Aprobaciones de build scripts para pnpm 11
data/boardly.db           Base local (se crea al arrancar; no versionada)
screenshots/              Capturas de la app (generadas con pnpm screenshot)
```

## API

La app usa una API JSON local. Resumen:

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/health` | Estado del servidor. |
| `GET` | `/api/boards` | Lista de tableros con su número de items. |
| `GET` | `/api/boards/:id` | Estado completo del tablero (board, grupos, estados, prioridades, personas, items, meta). |
| `POST` | `/api/boards` | Crea un tablero con su plantilla por defecto. |
| `PATCH` | `/api/boards/:id` | Renombra/icono y/o cambia settings (`kanbanColumn`, `divideEnabled`, `divideBy`). |
| `DELETE` | `/api/boards/:id` | Borra un tablero (no permite borrar el último). |
| `POST` | `/api/boards/:id/items` | Crea un item. |
| `PATCH` | `/api/items/:id` | Edita campos y/o mueve el item de grupo/estado/prioridad; si cambia de carril sin `position`, se añade al final. |
| `DELETE` | `/api/items/:id` | Borra un item. |
| `GET` / `POST` | `/api/people` | Lista / invita personas. |
| `POST` | `/api/reset` | Restaura los datos demo. |

Además, las fases y columnas tienen sus propios endpoints (todos devuelven el estado completo del tablero): `POST/PATCH/DELETE /api/boards/:id/groups[/:groupId]`, `POST /api/boards/:id/groups/order` con `{ groupIds }`, y los equivalentes `/statuses`, `/statuses/:statusId` y `/statuses/order` con `{ statusIds }`. Para reordenar tarjetas, `PATCH /api/items/:id` acepta opcionalmente `beforeId` o `afterId` (coloca el item justo antes/después de otra tarjeta del mismo tablero y renumera las posiciones 0..N-1); no se combina con `position` ni con ambos ids.

Los errores devuelven `{ "error": "..." }` con el código HTTP adecuado. Si se supera el límite de peticiones (1000/minuto por IP por defecto) la respuesta es `429` con `{ "error": "Too many requests…" }` y cabeceras `RateLimit`/`RateLimit-Policy`. El detalle completo de payloads, validaciones y semántica está en [`docs/CONTRACT.md`](docs/CONTRACT.md).

## Decisiones de diseño

- **Inspiración, no copia**: la interfaz toma la paleta, la densidad, los carriles de color, las tarjetas con chips y el panel *Widget settings* de la vista Kanban de monday.com, con marca propia (**Boardly**) y datos del tablero de referencia.
- **Idioma**: la UI está en inglés para coincidir con el tablero de referencia (*ABC February Catering*); el README está en español.
- **Todo local**: Figtree se sirve desde `public/fonts/`, los iconos son SVG inline y los avatares son locales (fotos de demostración de [randomuser.me](https://randomuser.me/)). No hay peticiones a CDNs.
- **Persistencia real**: cada acción relevante se guarda en SQLite; recargar la página conserva tableros, items, settings y equipo. El estado de UI (filtros, búsqueda, vista, sidebar) se reinicia al recargar salvo la preferencia de sidebar y el último tablero, que se guardan en `localStorage`.
- **Settings por tablero**: *Kanban Column* y *Divide by* se guardan en la tabla `boards`. Si `Divide by` coincide con la columna Kanban, la UI lo corrige automáticamente (cambia `Divide by` a *Group*) y el servidor rechaza combinaciones inválidas.
- **Drag & drop**: se sueltan tarjetas sobre un carril; el item se añade al final de ese carril y se actualiza su campo de agrupación. No hay reordenación manual dentro del mismo carril (la posición se conserva y las tarjetas se ordenan por `position`).
- **Rate limiting**: middleware global `express-rate-limit` (API, estáticos y fallback SPA) para acotar trabajo de base de datos/sistema de archivos por IP. Se añadió tras la primera corrida de CodeQL; el límite es configurable (`createApp({ rateLimitMax })`) y los tests verifican el `429`.

## Limitaciones conocidas

- App local de un solo usuario: sin autenticación, permisos ni colaboración en tiempo real.
- No hay hilo de comentarios tipo monday: el icono de nota abre las **Notes** del item y el de actividad muestra **Activity** con creado / última actualización (no un historial detallado de cada cambio).
- Las **prioridades** (High/Medium/Low) y los campos de un item son fijos (título, cantidad, fecha, estado, prioridad, responsables, notas); no hay campos personalizados. Las fases y columnas sí se pueden crear, renombrar, recolorear, reordenar y eliminar.
- La reordenación de tarjetas es solo por drag & drop (no hay botones de subir/bajar ni atajos de teclado para mover tarjetas). En pantallas táctiles el drag & drop HTML5 puede no funcionar en todos los navegadores móviles.
- No se han incluido *Integrate* ni *Automate* de monday.com; el foco es la gestión Kanban.
- Las vistas son fijas (no se pueden crear vistas personalizadas).
- La edición es por modal; la tabla no tiene edición inline.

## Créditos

- Inspirado en la vista Kanban de [monday.com](https://monday.com/). Boardly no está afiliado a monday.com.
- Tipografía [Figtree](https://fonts.google.com/specimen/Figtree) vía `@fontsource-variable/figtree` (SIL Open Font License).
- Avatares de demostración de [randomuser.me](https://randomuser.me/).
- Iconos SVG propios, basados en trazos simples de estilo Feather/Lucide.
