# Integración opcional con Google Gemini

Esta capa permite que Gemini **redacte** las respuestas breves del bot de
captura de leads. **No reemplaza** las reglas deterministas, la persistencia, la
máquina de estados ni los envíos: el motor extrae y valida los datos, calcula el
paso y el estado, y el modelo solo propone el texto del mensaje.

- Proveedor único: Google Gemini mediante el SDK oficial `@google/genai`.
- La IA no persiste, no envía mensajes por sí misma, no extrae datos del lead, no
  cambia el paso ni el estado y no aprueba `listo_pipedrive`.
- En modo `total` Gemini redacta **todas** las respuestas de texto. El guion
  editable de PostgreSQL (`guion_flujo_lead`) sigue siendo el respaldo si la IA
  falla o se agota el presupuesto.
- Las respuestas de IA son una sola frase de máximo 160 caracteres para reducir
  tokens de salida.
- `IA_ACTIVA` es independiente de `WHATSAPP_BOT_ACTIVO`: activar la IA no activa
  el bot, y el bot puede funcionar sin IA.

## Flujo

```text
mensaje entrante
  └─ ProcesarMensajeAutorespuesta
       ├─ handoff determinista (esSolicitudDeHumano) ──▶ en_asesor, sin IA
       └─ OrquestadorRespuestaLead
            1. interpretarMensaje + aplicarInterpretacion (determinista)
            2. ¿modo total o mensaje ambiguo? ──no──▶ guion determinista
            3. sí ──▶ GenerarRespuestaIA
                        ├─ reserva del presupuesto diario (consumo_ia_diario)
                        ├─ ProveedorGeminiRespuesta (respuestaRespaldo: null)
                        └─ normalización a una frase de 160 caracteres
            4. si la IA pide humanos sin detección determinista ──▶ se descarta
            5. una sola escritura en `leads` y un solo envío por `EnviarMensajeSaliente`
```

El prompt y el contexto viven en `autorespuestas`: indican el objetivo de la
respuesta (derivado de la clave determinista), los datos ya capturados de forma
minimizada (nombre y correo nunca se envían) y el historial reciente con correos
y teléfonos enmascarados. El módulo `ia` solo transporta ese texto.

### Cuándo se consulta a Gemini

Depende de `IA_MODO`:

- `total`: se consulta en todos los mensajes de texto, incluidos saludos,
  agradecimientos y pasos que el determinista ya entendió.
- `asistido`: solo cuando la interpretación determinista no entendió el mensaje:
  - `claveRespuesta` es `nombre_invalido`, `correo_invalido`, `correo_ambiguo`,
    `producto_invalido`, `producto_referencia_vacia`, `cantidad_invalida`,
    `cantidad_ambigua`, `cantidad_rango`, `cantidad_tecnica` o
    `ubicacion_invalida`;
  - o la intención es `correccion` y no hubo cambios relevantes.
- `sombra`: igual que `asistido`, pero solo compara y nunca aplica.

En ningún modo se consulta para solicitudes de atención humana ni cuando el
resultado determinista ya es `listo_pipedrive`. La decisión de derivar a un asesor
o de completar el lead sigue siendo determinista y, una vez en `en_asesor`, el
bot deja de responder esa conversación.

### Intérprete conversacional anterior

`InterpretarMensajeLead` y `InterpreteConversacionalIA` siguen en el repositorio
y se documentan más abajo como referencia histórica. Ya no se cablean en
`servidor.ts`, `trabajador.ts` ni `simulador.ts`: la IA no propone datos ni
sugerencias. El contrato de sugerencias y sus salvaguardas quedaron sin efecto
para la orquestación actual.

## Contrato de sugerencias

El adaptador devuelve el mismo contrato que usa el intérprete determinista:

```ts
type SugerenciasInterpretacion = {
  nombre?: string | null
  correo?: string | null
  productos?: readonly { nombre: string; cantidad?: number | null }[]
  operacionProductos?: 'agregar' | 'reemplazar' | null
  cantidad?: number | null
  ciudad?: string | null
}
```

El esquema Zod (`esquema-interpretacion-ia.ts`) es estricto: cualquier campo
desconocido, tipo incorrecto o JSON inválido descarta la respuesta completa y se
usa el resultado determinista. El JSON Schema que se envía a Gemini se mantiene
alineado con ese esquema.

Las sugerencias no se aplican a ciegas:

- un nombre sugerido debe aparecer en el mensaje del cliente;
- un producto debe estar respaldado por el texto o por el contexto de producto;
- correo, cantidad y ciudad se validan con las mismas reglas de negocio;
- los productos de catálogo se resuelven con el catálogo local.

## Respuesta redactada por la IA (solo texto)

El contrato de salida incluye `respuesta: string | null`. Es una sola frase en
español, de máximo 160 caracteres, que Gemini redacta a partir de la respuesta
que enviaría el flujo determinista (`respuestaGuion`) o, si no existe, del estado
del lead.

- En modo `total` se usa como cuerpo de la respuesta en todos los mensajes,
  siempre que el resultado final conserve la misma acción determinista con la que
  se redactó. Si las sugerencias de la IA cambian la acción final, el texto
  quedaría desfasado y se usa el guion.
- En modo `asistido` se usa solo como rescate, cuando el resultado final conserva
  una clave sin respuesta útil (`nombre_invalido`, `correo_invalido`,
  `correo_ambiguo`, `producto_invalido`, `producto_referencia_vacia`,
  `cantidad_invalida` o `ubicacion_invalida`).
- En modo `sombra` nunca se usa.
- Las claves cuya respuesta determinista ya aporta candidatos concretos (por
  ejemplo `producto_referencia`) conservan el guion en `asistido`; en `total` la
  IA puede reescribir el texto, pero no cambia los candidatos.
- No cambia datos, paso, estado ni `listo_pipedrive`; no se persiste en el lead.
  Cada mensaje vuelve a pasar por el motor determinista.
- No puede inventar productos, precios, existencias, plazos ni promesas.
- Si Gemini falla, tarda, devuelve una respuesta vacía o un texto fuera del
  esquema, se conserva el guion determinista.
- Se envía con `EnviarMensajeSaliente` como cualquier otro mensaje; el adaptador
  nunca envía por su cuenta.
- El prompt pide una sola frase y el adaptador recorta a 160 caracteres antes de
  devolver la salida. El esquema Zod admite hasta 200 para no descartar textos
  apenas más largos.

## Minimización de datos

Nunca se envían el nombre ni el correo ya capturados. Al proveedor solo viajan:

- el texto del mensaje del cliente;
- `pasoActual`, `estado` y `aclaracionPendiente`;
- booleanos `tieneNombre` y `tieneCorreo`;
- cantidad, cantidad aproximada y ciudad;
- productos confirmados (nombre y cantidad);
- contexto de producto: última consulta, marca, contadores, sugerencias y
  rechazados;
- `respuestaGuion` en modo `total`: el texto determinista ya interpolado, sin
  `{{nombre}}` ni `{{correo}}`. Si el guion usa esos marcadores, no se envía a la
  IA y se responde con el guion normal.

Los logs redactan `*.claveApi`, `*.apiKey`, `*.GEMINI_API_KEY`, `*.texto` y
`*.prompt`. No se registran el mensaje completo ni la respuesta cruda del modelo.

## Modos

- `asistido` (por defecto): Gemini redacta solo cuando el determinista no
  entendió el mensaje o una corrección no produjo cambios; si no, se usa el guion.
- `total`: Gemini redacta todas las respuestas. El determinista sigue extrayendo
  y validando datos, paso y estado; la IA solo propone el texto. Si falla o se
  agota el presupuesto, se usa el guion.
- `sombra`: consulta a Gemini y registra la comparación, pero **nunca** modifica el
  lead ni usa la respuesta redactada. Útil para evaluar calidad.

`total` consume una llamada por mensaje y por eso suele costar más que `asistido`.
Las respuestas cortas y `thinking_level: 'minimal'` reducen los tokens de salida,
pero el prompt de entrada sigue siendo el costo principal.

## Salvaguardas

El resultado asistido se descarta y se conserva el determinista cuando:

- `sombra`: el modo es `sombra`.
- `sin_mejora`: el resultado asistido es idéntico al determinista.
- `cambio_estado`: el asistido cambiaría el estado del lead salvo el caso de
  completado.
- `riesgo_completado`: el asistido intentaría pasar a `listo_pipedrive` sin
  aclaración pendiente.
- `aclaracion_completaria`: el asistido completaría el lead pero Gemini pidió
  aclaración.
- `regresion`: el asistido perdería nombre, correo, cantidad, ubicación, solicitud
  o productos ya capturados.
- `error`: Gemini falló, agotó el tiempo, devolvió datos inválidos o el
  cortacircuitos está abierto.

En todos los casos se registra el diagnóstico (`claveDeterminista`,
`claveAsistida`, `intencionIA`, `requiereAclaracion`) sin datos personales.

## Timeout, reintentos y cortacircuitos

- La consulta se ejecuta dentro de `IA_TIMEOUT_MS` (500–30000 ms; 4000 por
  defecto). El webhook de Meta espera la respuesta como máximo ese tiempo.
- Solo se reintenta **una vez** ante errores `5xx` o de red, dentro del
  presupuesto total.
- El cortacircuitos es en memoria y por proceso (servidor y worker no lo
  comparten):
  - autenticación, permisos, modelo o configuración: 5 min;
  - cuota agotada: 60 s;
  - red, timeout o error del proveedor: 15 s.

Una respuesta inválida del modelo no abre el cortacircuitos: es un problema de
contenido, no una caída del proveedor.

## Variables de entorno

- `IA_ACTIVA` (opcional, `false` por defecto): activa la capa de IA. No modifica
  el bot de WhatsApp.
- `IA_PROVEEDOR` (opcional, `gemini`): único valor admitido. Un valor distinto
  invalida el arranque.
- `IA_MODELO` (opcional, `gemini-3.5-flash-lite`): modelo de Gemini.
- `GEMINI_API_KEY` (solo si `IA_ACTIVA=true`): credencial de Google AI Studio. Si
  falta, se registra un aviso y se usa el flujo determinista.
- `IA_TIMEOUT_MS` (opcional, `4000`): presupuesto total de la consulta
  (500–30000 ms).
- `IA_MODO` (opcional, `asistido`): `sombra`, `asistido` o `total`.
- `IA_MAX_TOKENS_SALIDA` (opcional, `256`): límite de tokens de salida
  (64–4096). Con respuestas de una frase, `256` es suficiente.

No existen alias: el código solo lee estos nombres. Variables antiguas como
`GEMINI_MODEL` o `GEMINI_TIMEOUT_MS` se ignoran.

## Activación

1. Copiar el bloque de `.env.example` a `.env` (o al gestor de secretos).
2. Definir la credencial y activar la IA:

   ```dotenv
   WHATSAPP_BOT_ACTIVO=true
   IA_ACTIVA=true
   IA_PROVEEDOR=gemini
   IA_MODELO=gemini-3.5-flash-lite
   GEMINI_API_KEY=<credencial>
   IA_TIMEOUT_MS=4000
   IA_MODO=total
   IA_MAX_TOKENS_SALIDA=256
   ```

   Con `IA_MODO=total`, Gemini redacta todas las respuestas del bot. Con
   `asistido`, solo interviene en mensajes ambiguos; con `sombra`, solo compara.

3. Mantener `WHATSAPP_DRY_RUN=true` hasta validar el flujo con el simulador.
4. Arrancar servidor/worker (o el simulador) y revisar los logs
   `modoRespuestas` y `modeloIA` del arranque.

> `dotenv` **no sobrescribe** variables que ya existan en el proceso. Si en la
> misma sesión de PowerShell se ejecutó `$env:IA_ACTIVA = 'false'` (por ejemplo,
> para comparar el flujo determinista), el valor del `.env` se ignora y el bot
> sigue respondiendo con el guion. Lo mismo aplica a `IA_MODO`, `IA_MODELO` y
> `GEMINI_API_KEY`. Limpiar esas variables antes de arrancar:
>
> ```powershell
> Remove-Item Env:IA_ACTIVA, Env:IA_MODO, Env:IA_PROVEEDOR, Env:IA_MODELO,
>   Env:GEMINI_API_KEY, Env:IA_TIMEOUT_MS, Env:IA_MAX_TOKENS_SALIDA `
>   -ErrorAction SilentlyContinue
> ```
>
> `tsx watch` reinicia el proceso al cambiar un `.ts`, pero **no recarga el
> `.env`**: si se edita el archivo hay que detener y volver a arrancar. El log de
> arranque debe mostrar `"modoRespuestas":"total"`, `"iaActiva":true` y
> `"iaClaveConfigurada":true`. Si aparece `"modoRespuestas":"reglas"`, la IA no
> se construyó (revisar `IA_ACTIVA`, la credencial y las variables de la sesión).

### Vuelta al flujo determinista

- Cambiar `IA_ACTIVA=false` y reiniciar el proceso. No hace falta borrar
  `GEMINI_API_KEY`.
- Alternativa inmediata sin reiniciar la lógica: `IA_MODO=sombra` deja de aplicar
  sugerencias pero sigue consumiendo cuota.
- Si se elimina `GEMINI_API_KEY` con `IA_ACTIVA=true`, el arranque **no falla**:
  se registra un warning y el bot sigue determinista.

## Pruebas

- `tests/prueba-configuracion-ia.test.ts` — valores por defecto, validación y
  separación entre `IA_ACTIVA` y `WHATSAPP_BOT_ACTIVO`.
- `tests/prueba-interprete-gemini.test.ts` — esquema Zod, respuesta de rescate,
  respuesta inválida, reintento único, cortacircuitos y timeout.
- `tests/prueba-orquestador-respuesta-lead.test.ts` — decisión sombra/asistido/total,
  redacción de la IA, respaldo determinista por error o presupuesto, descarte del
  handoff de la IA y enmascarado del historial y del mensaje actual.
- `tests/prueba-procesador-con-orquestador.test.ts` — envío del texto redactado y
  handoff determinista irreversible sin consultar a la IA.
- `tests/prueba-generar-respuesta-ia.test.ts` — reserva de presupuesto,
  normalización, reintento y fallback por error.
- `tests/prueba-base-datos-local.test.ts` — PGlite embebido del simulador, sin
  PostgreSQL ni Docker.

Los contratos antiguos siguen cubiertos por `tests/prueba-interpretacion-asistida.test.ts`,
`tests/prueba-autorespuestas.test.ts` y `tests/integracion/prueba-autorespuestas-ia.test.ts`,
pero ya no se cablean en producción. Los clientes falsos
(`tests/helpers/ia-falsa.ts` y `tests/helpers/ia-respuesta-falsa.ts`) evitan
consumir cuota real.

## Verificación en PowerShell

```powershell
npm run typecheck
npm run lint
npm run format:check
npm test
docker compose up -d --wait db
npm run test:integracion
npm run build
```

Para probar la conversación sin proveedor real, usar el simulador:

```powershell
# Limpiar valores de sesiones anteriores: dotenv no los sobrescribe.
Remove-Item Env:IA_ACTIVA, Env:IA_MODO, Env:IA_PROVEEDOR, Env:IA_MODELO,
  Env:GEMINI_API_KEY, Env:IA_TIMEOUT_MS, Env:IA_MAX_TOKENS_SALIDA `
  -ErrorAction SilentlyContinue

$env:NODE_ENV = 'development'
$env:WHATSAPP_DRY_RUN = 'true'
$env:WHATSAPP_SEGUIMIENTOS_ACTIVOS = 'false'
# El simulador usa PGlite en memoria: no necesita DATABASE_URL ni Docker.
$env:WHATSAPP_BOT_ACTIVO = 'true'
$env:IA_ACTIVA = 'false'   # primero comparar el flujo determinista
npm run simulador
```

Para volver a probar con IA, detener el simulador, quitar el valor de la sesión y
arrancarlo de nuevo:

```powershell
Remove-Item Env:IA_ACTIVA -ErrorAction SilentlyContinue
$env:LOG_LEVEL = 'debug'   # muestra respuesta_lead_ia_* y métricas
npm run simulador
```

Después se puede repetir con `IA_ACTIVA=true` e `IA_MODO=sombra` para comparar
sin enviar el texto de Gemini. Para que Gemini redacte solo cuando el motor no
entiende, usar `IA_MODO=asistido`. Para que redacte todas las respuestas, usar
`IA_MODO=total`. En cualquier caso los datos, el paso y el estado siguen siendo
deterministas.

En cualquier modo, si `WHATSAPP_BOT_NUMEROS_PERMITIDOS` no está vacía, hay que
incluir el número del simulador (`5219999999999`) o dejarla vacía:

```powershell
$env:WHATSAPP_BOT_NUMEROS_PERMITIDOS = ''
$env:IA_ACTIVA = 'true'
$env:IA_MODO = 'total'
$env:GEMINI_API_KEY = '<credencial>'
$env:IA_MAX_TOKENS_SALIDA = '256'
npm run simulador
```

## Limitaciones conocidas

- El webhook de Meta espera la IA de forma síncrona; si la latencia del proveedor
  es un problema, la migración natural es reutilizar el patrón de inbox asíncrono
  de 360dialog.
- `correo_ambiguo` se detecta antes de consultar sugerencias, por lo que la IA no
  puede resolver ese caso con datos; solo puede aportar texto (rescate en
  `asistido`, reescritura en `total`).
- La respuesta redactada por la IA no se guarda como parte del lead: si el cliente
  insiste, cada mensaje vuelve a pasar por el determinista.
- `total` hace una llamada a Gemini por mensaje. Si el costo importa, `asistido`
  solo consulta en mensajes ambiguos.
- El cortacircuitos no se comparte entre procesos ni se persiste.
- La calidad de la extracción depende del modelo configurado; `sombra` es el modo
  recomendado para evaluar cambios de modelo.
