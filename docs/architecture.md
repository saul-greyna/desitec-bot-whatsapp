# Arquitectura — desitec-bot-whatsapp

Monolito modular con arquitectura limpia/hexagonal, en TypeScript ESM estricto.

## Capas y regla de dependencias

```
presentation (rutas Fastify, validaciones HTTP)
   ↓
application (casos de uso, puertos)
   ↓
domain (entidades, tipos, interfaces de repositorio)
   ↓
infrastructure (repositorios Drizzle, HMAC, transacciones)
```

- `domain` **no** depende de Fastify, Drizzle, Meta ni Pipedrive.
- Las interfaces (puertos) se declaran en `domain`/`application`; las
  implementaciones en `infrastructure`.
- `shared/` contiene configuración, logging, errores, base de datos y utilidades
  de seguridad; es la capa más interna.

## Módulos

| Módulo                  | Responsabilidad                                                                                                 |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| `whatsapp`              | Verificación, resolución de cuenta, recepción y normalización de eventos, HMAC, proveedores de mensajería.      |
| `contacts`              | Entidad Contacto y su repositorio.                                                                              |
| `conversations`         | Entidades Conversación/Mensaje y sus repositorios.                                                              |
| `pipedrive` (pendiente) | Integración con Pipedrive (fase posterior).                                                                     |
| `followups`             | Plantillas, reglas y seguimientos programados; programación y procesamiento.                                    |
| `autorespuestas`        | Flujo de captura de leads: guion editable, máquina de pasos, persistencia e interpretación asistida opcional.   |
| `ia`                    | Generación genérica de respuestas con Gemini, presupuesto diario y cortacircuitos; no conoce el modelo de lead. |

## Selección de proveedor de mensajería

Cada cuenta (`cuentas_whatsapp.proveedor`) declara su proveedor: `meta` (WhatsApp
Cloud API) o `360dialog` (WABA v2). `EnrutadorProveedorMensajes` implementa el
puerto `ProveedorMensajes` y delega en el adapter correspondiente
(`ProveedorMetaMensajes` o `Proveedor360DialogMensajes`) según
`EntradaEnviarMensaje.proveedor`. Los puertos de envío transportan `credencial`
(sin conocer de dónde sale) y `ResolverCredencialCuentaEntorno` la resuelve por
`credencial_ref` desde variables de entorno; las cuentas `meta` sin referencia
usan `token_acceso` durante la transición. Cuentas nuevas sin `proveedor`
declarado usan `PROVEEDOR_MENSAJERIA_DEFECTO` (por defecto `360dialog`).

## Flujo del webhook de Meta (POST /webhooks/whatsapp)

1. Fastify captura el **cuerpo original** en `solicitud.cuerpoCrudo`
   (`shared/http/cuerpo-crudo.ts`, parser de `application/json` con `parseAs: buffer`).
2. La ruta valida `X-Hub-Signature-256` (`HMAC-SHA256` sobre el cuerpo crudo con
   `META_APP_SECRET`) usando `timingSafeEqual`.
3. Se valida la estructura externa del evento con Zod (`payload-webhook.ts`,
   esquemas `objetoLibre` para tolerar campos desconocidos de Meta).
4. `RecibirEventoWhatsApp` computa `claveEvento = hashSha256(cuerpoCrudo)` para la
   idempotencia por evento (`eventos_webhook.clave_evento` único).
5. Itera **todas** las `entry[]`/`changes[]`, mensajes y estados.
6. `ResolverCuentaWhatsApp` resuelve la cuenta por `metadata.phone_number_id`
   (solo cuentas activas); si no existe, se registra el evento como `ignorado`.
7. Por cada mensaje entrante, `RegistrarMensajeEntrante` ejecuta una **transacción**:
   `BuscarOCrearContacto` → `BuscarOCrearConversacion` (única por cuenta+contacto) →
   `insertarEntrante` con `INSERT ... ON CONFLICT DO NOTHING` sobre
   `id_mensaje_meta` (anti-duplicado).
8. Si el mensaje se insertó (no era duplicado) y
   `WHATSAPP_PAUSAR_SEGUIMIENTOS_POR_RESPUESTA` está activo,
   `PausadorSeguimientosRespuesta` (adapter en `followups/infrastructure/adapters`
   que implementa el puerto `whatsapp/application/ports/pausador-seguimientos`)
   cancela los seguimientos `pendiente` de la conversación con motivo
   `respuesta_cliente`. Es best-effort: un fallo se registra y no rompe el webhook.
9. Si el mensaje se insertó, `WHATSAPP_BOT_ACTIVO` está activo y el remitente
   pasa el filtro opcional `WHATSAPP_BOT_NUMEROS_PERMITIDOS`,
   `ProcesarMensajeAutorespuesta` (puerto `whatsapp/application/ports/procesador-autorespuesta`)
   construye un `ContextoMensajeLead` y llama a `procesarMensajeLead` (o a
   `InterpretarMensajeLead` cuando la IA opcional está activa), que
   interpreta y aplica el mensaje: crea o continúa el `lead` de la conversación,
   extrae datos del primer mensaje, CTA del sitio y correcciones explícitas,
   guarda el campo capturado y responde con el texto del guion vía
   `EnviarMensajeSaliente`. Las correcciones de nombre, correo, ciudad, cantidad y
   modelo conservan el paso pendiente y no reinician el flujo. Una corrección con
   varios modelos se agrega a la lista existente en lugar de reemplazarla. Los CTA
   de producto guardan el producto; el CTA global no inventa producto. En ambos
   casos se pide el siguiente dato sin enviar información del producto.
   `evaluarPaso` queda como utilidad aislada para validar un dato suelto; no
   participa del flujo del bot. Antes de validar el paso,
   `detectar-solicitud-humano` reconoce pedidos de atención humana: el lead pasa
   a `en_asesor`, se pausan sus seguimientos y se responde `paso_a_asesor`; el
   bot deja de responder esa conversación. Es best-effort: un fallo se registra y
   no rompe el webhook.
10. Los estados (`statuses`) actualizan el estado del mensaje existente si existe;
    los ecos de Coexistence (`smb_message_echoes`) se registran como salientes
    humanos (`insertarSalienteHumano`), pausan seguimientos con motivo
    `respuesta_asesor` y **no** disparan el bot.
11. El servidor responde **200 solo después de persistir**: si algo falla se lanza
    el error (5xx) para que Meta reintente.

## Flujo del webhook de 360dialog (POST /webhooks/360dialog)

Inbox asíncrono para Coexistence: la ruta solo autentica y persiste; el worker
procesa después (esto absorbe la latencia de la máquina de pasos del bot sin
arriesgar el timeout de 360dialog, que es de ~5 s).

1. La ruta lee `solicitud.cuerpoCrudo` y `x-webhook-token` (cabeceras HTTP en
   minúscula).
2. `RecibirEvento360Dialog` reconoce la carga útil: forma Cloud API (mensajes,
   estados, `smb_message_echoes`) o forma de sincronización Coexistence
   (`smb_app_state_sync` / `history` con `{ id, event, data: { metadata, ... } }`).
3. Resuelve la cuenta por `metadata.phone_number_id` y obtiene su secreto de
   webhook con `ResolverSecretoWebhookCuenta` (`webhook_secret_ref` →
   variable de entorno); compara con `timingSafeEqual` (`comparacionSegura`).
   Cuenta desconocida o token ausente/incorrecto → 401 `UNAUTHORIZED`.
4. Persiste el evento en `eventos_webhook` con `fuente='360dialog'`,
   `estado='recibido'` y `carga_util_original` (idempotencia por
   `clave_evento = hashSha256(cuerpoCrudo)`; duplicado → 200 sin duplicar).
5. Los eventos de sincronización se marcan `ignorado` de inmediato (no generan
   acciones comerciales).
6. Responde 200 `{ recibido: true }`.

El worker drena estos eventos en cada ciclo con `ProcesarEventosWebhookPendientes`
(`obtenerPendientesDeProcesar` → `ProcesarPayloadWhatsApp`, el mismo normalizador
que usa `RecibirEventoWhatsApp`): cuenta desconocida o carga no reconocible →
`ignorado`; éxito → `procesado`; error → `fallido` con `intentos` incrementado y
`proximo_intento_en` calculado con backoff exponencial (60 s, 2 min, 4 min… hasta
1 h). Tras 5 intentos el evento queda `fallido` definitivo
(`proximo_intento_en = null`). Los eventos `fallido` con reintento vencido se
vuelven a intentar en el siguiente ciclo.

## Redacción asistida opcional (Gemini)

`OrquestadorRespuestaLead` ejecuta primero el motor determinista, que es la
única fuente de datos, paso y estado. Después decide si consulta el puerto
genérico `GenerarRespuestaIA` según `IA_MODO`: en `total` consulta todos los
mensajes de texto; en `asistido` solo si la clave determinista es ambigua
(`nombre_invalido`, `correo_invalido`, `correo_ambiguo`, `producto_invalido`,
`producto_referencia_vacia`, `cantidad_invalida`, `cantidad_ambigua`,
`cantidad_rango`, `cantidad_tecnica`, `ubicacion_invalida`) o una corrección no
produjo cambios; en `sombra` solo compara y no envía el texto.

El prompt y el contexto comercial viven en `autorespuestas`; el módulo `ia`
recibe solo `instrucciones`, `contexto`, `historial` y
`respuestaRespaldo: null`. `GenerarRespuestaIA` reserva la solicitud en
`consumo_ia_diario`, llama a `ProveedorGeminiRespuesta` (`@google/genai`,
`thinking_level: 'minimal'`, timeout, un reintento para `5xx`/red y
cortacircuitos) y normaliza la salida a una frase de máximo 160 caracteres.
La IA no persiste ni envía: si falla, se agota el presupuesto o pide pasar con
un asesor sin que el motor lo haya detectado, se usa el guion determinista.
Nunca cambia datos, paso, estado ni `listo_pipedrive` y no se guarda en el lead.
El handoff a `en_asesor` lo decide `esSolicitudDeHumano` antes del orquestador
y es irreversible. La composición vive en `servidor.ts`, `trabajador.ts` y
`simulador.ts`; el detalle operativo está en `docs/integracion-gemini.md`.

## Casos de uso

- `VerificarWebhookWhatsApp` — reto GET con comparación segura.
- `RecibirEventoWhatsApp` — valida HMAC y orquesta el procesamiento de un webhook de Meta.
- `ProcesarPayloadWhatsApp` — normalizador compartido: mensajes entrantes, estados, ecos, pausa de seguimientos y bot.
- `RecibirEvento360Dialog` — inbox de 360dialog: token por cuenta, idempotencia y persistencia (sin procesar).
- `ProcesarEventosWebhookPendientes` — drena eventos `recibido` y reintenta los `fallido` vencidos (worker).
- `RegistrarMensajeSalienteHumano` — persiste ecos de Coexistence como salientes.
- `ResolverCuentaWhatsApp` — cuenta por `phone_number_id`.
- `RegistrarMensajeEntrante` — transacción contacto + conversación + mensaje.
- `BuscarOCrearContacto` / `BuscarOCrearConversacion` — búsqueda y creación idempotentes.
- `ProgramarSeguimientos` — crea seguimientos para las reglas activas de una conversación.
- `EnviarSeguimientoProgramado` — reverifica regla/estado comercial y envía por plantilla o texto.
- `ProcesarSeguimientosPendientes` — orquesta un lote de seguimientos vencidos.
- `ProcesarMensajeAutorespuesta` — captura del lead: crea o continúa el flujo, guarda el paso y responde.
- `InterpretarMensajeLead` — orquesta determinista + IA opcional y aplica las salvaguardas de estado/regresión.

## Flujo del worker (src/trabajador.ts)

Proceso separado del servidor HTTP (sin Fastify). En cada ciclo:

1. `ProcesarEventosWebhookPendientes` drena hasta `LOTE_EVENTOS` (50) eventos
   `recibido` (típicamente de 360dialog) y los `fallido` cuyo
   `proximo_intento_en` ya venció, y los procesa con `ProcesarPayloadWhatsApp`.
   Este paso corre siempre, aunque los seguimientos estén desactivados.
2. `ProcesarSeguimientosPendientes` (solo si `WHATSAPP_SEGUIMIENTOS_ACTIVOS`)
   recupera primero los seguimientos colgados en `en_proceso` durante más de
   10 minutos y luego reclama de forma atómica (un `UPDATE ... WHERE
estado='pendiente'`) los `pendiente` con `programado_para <= ahora` (hasta el
   tamaño de lote configurado).
3. Cada seguimiento reclamado se envía con `EnviarSeguimientoProgramado`:
   carga la regla activa, verifica `VerificadorEstadoComercial`, resuelve el
   destino (`RepositorioDestinoSeguimiento`: cuenta + contacto de la conversación)
   y envía con `ProveedorMensajes` (plantilla si `id_plantilla`, si no texto). Los
   `parametros` de la regla se interpolan con `interpolarVariables` (helper en
   `shared/texto`) usando nombre del contacto, `id_wa`, teléfono visible y nombre
   de la cuenta.
4. Éxito → `enviado`; fallo de envío → se incrementa `intentos` y, mientras no se
   alcance el máximo (3), se reprograma como `pendiente` con backoff exponencial
   desde 5 min; al agotar los intentos queda `fallido`.
   Regla inactiva/conversación inexistente/estado comercial no vigente →
   `cancelado`. El saliente se persiste vía `TransaccionMensajeEntrante`
   (`insertarSaliente` + `actualizarUltimoMensaje`).
5. El ciclo se repite cada `WHATSAPP_SEGUIMIENTOS_INTERVALO_MS`, sin solaparse, y
   se detiene ordenadamente con `SIGINT`/`SIGTERM` (espera el ciclo en curso y
   cierra el pool).

## Transaccionalidad

`TransaccionMensajeEntrante` (puerto en `whatsapp/application/ports`) expone
`ejecutar(trabajo)`; la implementación `TransaccionDrizzleMensajeEntrante` abre
`bd.transaccion` y construye los repositorios enlazados a la transacción,
garantizando atomicidad entre contacto, conversación y mensaje.

## Esquema de datos

Definido con Drizzle en `shared/db/schema/`. Tablas:

- `cuentas_whatsapp` — cuentas empresariales (código interno, `id_numero_telefono`,
  número visible, activa, `proveedor` —`meta`/`360dialog`—, `credencial_ref` y
  `webhook_secret_ref`: referencias a variables de entorno, nunca secretos en SQL).
- `contactos` — contactos únicos por `id_wa`.
- `conversaciones` — una por cuenta+contacto (índice único compuesto).
- `mensajes` — mensajes con `id_mensaje_meta` único (dedupe) y `carga_util` jsonb.
- `eventos_webhook` — auditoría/idempotencia con `clave_evento` único, `fuente`
  (`whatsapp`/`360dialog`), `estado`, `intentos`, `proximo_intento_en` y
  `carga_util_original` jsonb (reintentos del worker con backoff).
- `plantillas_whatsapp` — plantillas aprobadas de Meta (`nombre_meta`, `idioma`, `componentes`).
- `reglas_seguimiento` — reglas por cuenta (demora, plantilla o cuerpo,
  `parametros` jsonb con los valores de la plantilla, `activa`).
- `seguimientos_programados` — seguimientos por conversación+regla (único) con
  `programado_para`, `estado`, `intentos`, `id_mensaje_meta`, `error`,
  `motivo_cancelacion` y `enviado_en`.
- `leads` — un lead por conversación (único) con `nombre`, `correo`, `modelos`,
  `cantidad`, `ciudad`, `paso_actual`, `estado` y `completado_en`.
- `guion_flujo_lead` — textos editables del bot (`clave` único, `orden`, `texto`,
  `activo`); se siembran con `db:seed` e incluyen `paso_a_asesor`,
  `producto_agregado` y `productos_agregados`. Si falta este último se usa el
  singular como respaldo.

Las fechas usan `timestamptz`. Las migraciones se generan con `npm run db:generate`.
`RepositorioDrizzleSeguimientoProgramado.reclamarPendientes` filtra por
`estado`+`programado_para` (índice) y hace un `UPDATE ... WHERE estado='pendiente'
RETURNING` por fila, de modo que dos workers nunca reclaman el mismo seguimiento.
