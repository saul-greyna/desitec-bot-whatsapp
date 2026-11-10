# AGENTS.md

Reglas de desarrollo para OpenCode en el proyecto **desitec-bot-whatsapp**.

## Entorno Windows + WSL (obligatorio)

- Proyecto: paquete npm `desitec-bot-whatsapp`, repo GitHub `desitec-bot-whatsapp`. No cambiar nombre, gestor de paquetes ni stack.
- El desarrollo ocurre en Windows (VS Code/PowerShell). OpenCode corre **solo desde WSL** y accede a los archivos vía `/mnt/c/Users/Saul/Documents/Proyectos/Desitec/desitec-bot-whatsapp`.
- Node.js 24, npm, Git y Docker existen **solo en Windows**.
- **Nunca** ejecutar desde WSL: `npm install`, `npm run`, migraciones ni Docker. Ejecútalos en PowerShell de Windows.

  Consecuencias:
  - No crear otra copia del proyecto dentro del filesystem de WSL; editar siempre el directorio `/mnt/c/...`.
  - No ejecutar builds/CLIs que generen dependencias o artefactos de compilación Linux dentro del `node_modules` de Windows.
  - Para verificar (typecheck, lint, tests, build, migraciones) proporciona los comandos de PowerShell y solicita sus resultados en vez de ejecutarlos tú.

## Comandos (script de npm en package.json)

- `npm run dev` — servidor HTTP con `tsx watch src/servidor.ts`
- `npm run worker` — worker `tsx watch src/trabajador.ts`
- `npm run build` — `tsc -p tsconfig.json` → `dist/`
- `npm run start` — `node dist/servidor.js`
- `npm run typecheck` — `tsc --noEmit`
- `npm run lint` — `eslint .`
- `npm run format` — `prettier --write .` (formatea todo el repo)
- `npm run format:check` — `prettier --check .` (verificación usada en CI)
- `npm test` — `vitest run` (un solo test: `npx vitest run <ruta>`)
- `npm run test:integracion` — `vitest run --config vitest.integracion.config.ts`; usa una BD dedicada `desitec_bot_test` que se crea y migra sola (requiere `docker compose up -d --wait db`). Los archivos corren secuenciales (`fileParallelism: false`) porque comparten la misma BD.
- `npm run db:generate` — `drizzle-kit generate` → `drizzle/`
- `npm run db:migrate` — `tsx src/shared/db/migrar.ts` (migrador de `drizzle-orm`; usa este en vez de `drizzle-kit migrate`, que en 0.31.x oculta los errores de migración y sale con código 1 sin mensaje). Antes de migrar/sembrar, espera a Postgres con `docker compose up -d --wait db` (el `healthcheck` usa `pg_isready -h 127.0.0.1` por TCP); `db:migrate` y `db:seed` además reintentan la conexión al arrancar.

No hay script de `test:watch`. El formato se aplica con `npm run format` y el CI lo verifica con `npm run format:check`; `.editorconfig` fuerza `insert_final_newline`/LF para evitar fallos de Prettier por newline final o CRLF.

## TypeScript / ESM

- `strict: true`, `module: nodenext`, ESM (`"type": "module"`).
- `verbatimModuleSyntax` activo → imports solo de tipos deben usar `import type { ... }`.
- `exactOptionalPropertyTypes` → no asignar `undefined` a propiedades opcionales; omítelas.
- `noUncheckedIndexedAccess` → el acceso por índice devuelve `T | undefined`; acota antes de usar.
- Imports relativos en ESM/NodeNext requieren extensión explícita: `import { x } from './a.js'`.
- Evitar `any` y `as` innecesarios.
- Estado actual: `tsconfig.json` tiene `"types": ["node"]`, por lo que los tipos de Node (`process`, `Buffer`, etc.) se cargan automáticamente.

## Arquitectura

- Monolito modular (Clean/Hexagonal): un único microservicio desplegable organizado en módulos independientes.
- Módulos en `src/modules/`: `whatsapp`, `pipedrive`, `contacts`, `conversations`, `followups`, `autorespuestas`. Cada uno con las capas que necesite: `domain` (entidades, tipos, interfaces), `application` (casos de uso), `infrastructure` (persistencia/proveedores externos), `presentation` (rutas/validaciones HTTP).
- Regla de dependencias: el `domain` **no** puede depender de Fastify, Drizzle, Meta ni Pipedrive; las dependencias apuntan hacia las capas internas.
- `src/shared/` para configuración, logging (Pino), errores y base de datos; `src/app.ts`, `src/servidor.ts`, `src/trabajador.ts`; `drizzle/`, `tests/`, `docs/adr/`, `scripts/`.
- El worker es un proceso separado: drena eventos de webhook persistidos y procesa seguimientos programados en PostgreSQL — no usar temporizadores en memoria como mecanismo de programación.
- Patrones permitidos cuando haya necesidad real: Repository, Adapter, Strategy, State Machine, DI, Event-Driven, Outbox/Inbox. No crear abstracciones decorativas. Sin Redis/RabbitMQ/NestJS/Prisma/React sin justificación.

## Persistencia

- PostgreSQL + Drizzle. Tablas: cuentas empresariales de WhatsApp (`cuentas_whatsapp` incluye `proveedor` —`meta`/`360dialog`—, `credencial_ref` y `webhook_secret_ref` —referencias a variables de entorno— y `token_acceso` legado de Meta), contactos, conversaciones, mensajes, referencias a persona/deal de Pipedrive, reglas de seguimiento, seguimientos programados, eventos de webhook procesados (`fuente`, `carga_util_original`), leads de captura (`leads`) y guion editable del bot (`guion_flujo_lead`). Los secretos viven en `.env`/gestor de secretos, nunca en PostgreSQL.
- Cada conversación conserva el número empresarial que la originó; un teléfono puede corresponder a varias oportunidades → no asumir unicidad.
- Fechas con zona horaria; toda relación debe quedar indexada.
- Cambios de esquema ⇒ generar migración con `npm run db:generate` y aplicar con `db:migrate`.

## Seguridad y reglas comerciales

- Modo `DRY_RUN` activado por defecto: sin envíos reales en desarrollo. No implementar envíos reales sin credenciales, validación y pruebas.
- Webhooks de Meta: validar firma HMAC-SHA256 con el **cuerpo original** de la solicitud (raw body). Webhooks de 360dialog: exigir `X-Webhook-Token` por cuenta (resuelto por `phone_number_id`). Webhooks de Pipedrive según su mecanismo oficial.
- Idempotencia: eventos repetidos no ejecutan acciones comerciales dos veces.
- Todos los llamados externos manejan errores y timeouts; los registros no exponen tokens ni datos personales innecesarios.
- Seguimientos: reverificar el estado comercial antes de enviar, respetar consentimiento/cancelación, pausar la secuencia cuando el cliente responde, usar plantillas aprobadas de Meta fuera de la ventana de atención.
- **Fase 2 (envío):** el caso de uso `EnviarMensajeSaliente` valida la ventana de atención (flag `WHATSAPP_VENTANA_ATENCION_ACTIVA`) y usa `ProveedorMensajes` (implementado por `EnrutadorProveedorMensajes`, que delega en `ProveedorMetaMensajes` o `Proveedor360DialogMensajes`; fetch con AbortController y credencial resuelta por `ResolverCredencialCuentaEntorno`). Los salientes se persisten con `direccion='saliente'`, `id_mensaje_meta` y `estado`. Si el envío al proveedor falla, **no** se persiste el mensaje saliente.
- **Endpoint interno:** `POST /api/mensajes` y `POST /api/seguimientos` exigen `x-api-key-interna` igual a `API_INTERNAL_KEY` (comparación en tiempo constante); si no hay `API_INTERNAL_KEY`, las rutas no se registran (404).
- **Fase 3 (seguimientos):** el módulo `followups` usa tablas `plantillas_whatsapp`, `reglas_seguimiento` y `seguimientos_programados` (una por conversación+regla). `ProgramarSeguimientos` los crea desde las reglas activas; el worker (`npm run worker`) procesa lotes de vencidos con `ProcesarSeguimientosPendientes`/`EnviarSeguimientoProgramado` (reverifica regla activa y `VerificadorEstadoComercial`, resuelve el destino de la conversación, interpola `reglas_seguimiento.parametros` con `{{nombre}}`/`{{id_wa}}`/`{{telefono}}`/`{{cuenta}}` y envía por plantilla o texto). Nunca usar temporizadores en memoria. El worker hace polling cada `WHATSAPP_SEGUIMIENTOS_INTERVALO_MS` (lote `WHATSAPP_SEGUIMIENTOS_LOTE`) y cierra ordenadamente con `SIGINT`/`SIGTERM`. Con `WHATSAPP_PAUSAR_SEGUIMIENTOS_POR_RESPUESTA=true` (default `false`), un mensaje entrante nuevo pausa los seguimientos `pendiente` de la conversación (motivo `respuesta_cliente`) vía `PausadorSeguimientosRespuesta`, de forma best-effort; un eco del asesor los pausa siempre con motivo `respuesta_asesor`.
- **Fase 4 (bot de leads):** el módulo `autorespuestas` captura datos del lead por conversación con el guion editable de `guion_flujo_lead` (sembrado por `db:seed`). `ProcesarMensajeAutorespuesta` crea/actualiza `leads` (nombre, correo validado, modelos, cantidad entero > 0, ciudad) y responde vía `EnviarMensajeSaliente`. Con `WHATSAPP_BOT_ACTIVO=true` (default `false`), el hook en `RecibirEventoWhatsApp` procesa solo mensajes entrantes nuevos, best-effort. Si `WHATSAPP_BOT_NUMEROS_PERMITIDOS` no está vacía, solo esos remitentes activan el bot (comparación normalizada: sin `+`/espacios y sin lada `52`/`521`). Si el mensaje solicita atención humana, el lead pasa a `en_asesor`, se pausan sus seguimientos pendientes y se responde con `paso_a_asesor`; el bot deja de responder esa conversación y no se reactiva automáticamente. Al completar, el lead pasa a `listo_pipedrive` + `completado_en` y el bot deja de responder. Los ecos de Coexistence no disparan el bot.
- **Fase 5 (360dialog / Coexistence):** `cuentas_whatsapp.proveedor` decide el adapter de envío y la ruta de webhook; los secretos se resuelven por `credencial_ref`/`webhook_secret_ref` desde el entorno. `POST /webhooks/360dialog` implementa un **inbox asíncrono**: autentica `X-Webhook-Token` por cuenta, persiste con `fuente='360dialog'` y responde 200; el worker drena los `recibido` con `ProcesarEventosWebhookPendientes` (normalización compartida `ProcesarPayloadWhatsApp`). `smb_message_echoes` → `insertarSalienteHumano` + pausa `respuesta_asesor`; `smb_app_state_sync`/`history` → `ignorado`. La lógica de negocio se comparte con Meta: no duplicar normalización ni reglas comerciales por proveedor.
- **Capa opcional de IA (Gemini):** `InterpretarMensajeLead` ejecuta primero el intérprete determinista. Con `IA_MODO=total` consulta `InterpreteConversacionalIA` en todos los mensajes y usa su `respuesta` (una frase, máximo 160 caracteres) como cuerpo si la acción final coincide con la determinista; con `IA_MODO=asistido` solo consulta cuando el mensaje queda ambiguo y usa un texto de rescate si el resultado final sigue sin respuesta útil; `sombra` solo compara. `ProveedorGeminiInterpretacion` usa `@google/genai`, `thinking_level: 'minimal'`, valida la salida con Zod, aplica `IA_TIMEOUT_MS`, un único reintento para `5xx`/red y un cortacircuitos en memoria. La IA propone sugerencias que el motor determinista vuelve a validar y reescribe el texto; no persiste, no envía por su cuenta, no cambia el estado, no modifica el paso y no aprueba `listo_pipedrive`. El handoff humano y el lead completado siguen siendo deterministas. La respuesta se envía por `EnviarMensajeSaliente`; no queda guardada en la conversación, así que el siguiente mensaje vuelve a pasar por el determinista. Si la IA cambia el estado, pierde datos ya capturados, no aporta mejoras, falla o su texto queda desfasado, se conserva el determinista. Variables exactas: `IA_ACTIVA`, `IA_PROVEEDOR`, `IA_MODELO`, `GEMINI_API_KEY`, `IA_TIMEOUT_MS`, `IA_MODO` y `IA_MAX_TOKENS_SALIDA`; no usar alias. `IA_ACTIVA` no altera `WHATSAPP_BOT_ACTIVO`. Detalle en `docs/integracion-gemini.md`.
- No exponer endpoints de webhook que aparenten validar eventos sin validarlos: si la verificación no está implementada, el endpoint queda explícitamente bloqueado.
- No incluir claves, tokens ni datos personales reales en el repo (ver `.env.example`).

## Estructura esperada del repo

Presente: `package.json`, `package-lock.json`, `tsconfig.json`, `.gitignore`, `.gitattributes`, `.editorconfig`, `.prettierignore`, `node_modules/`.
Creados con la Fase 1: `eslint.config.js`, `.prettierrc`, `.env.example`, `drizzle.config.ts`, `README.md`, `Dockerfile`, `compose.yaml`, `.dockerignore`, `.github/workflows/ci.yml`.
Incluye `scripts/` para utilidades manuales.
