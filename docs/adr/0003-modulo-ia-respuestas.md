# ADR-0003 — Módulo genérico de IA para redactar respuestas

- Estado: aceptado
- Fecha: 2026-11-17
- Decisión: `Etapa A`

## Contexto

La integración actual vive dentro de `autorespuestas` y mezcla dos
responsabilidades: extraer datos del lead con IA y reescribir respuestas. Eso
acopla el proveedor, el cortacircuitos y el cliente de Gemini a las reglas del
bot de leads, dificulta reutilizarlos y hace que el presupuesto de tokens se
gestione en memoria o no se gestione.

La nueva arquitectura quiere que el modelo **redacte** la respuesta comercial y
pueda pedir el paso a un asesor, pero que los datos, el paso y el estado sigan
siendo deterministas. El worker decide si responde la IA o el motor de reglas
según el consumo real de tokens.

## Decisión

- Crear `src/modules/ia` como módulo genérico con:
  - puerto `GeneradorRespuestaIA` (`instrucciones`, `contexto`, `historial`,
    `respuestaRespaldo` → `texto`, `derivarAHumano`, tokens);
  - caso de uso `GenerarRespuestaIA`, que reserva una solicitud del presupuesto,
    normaliza el texto a una frase de máximo 160 caracteres y devuelve
    `usada: false` ante cualquier fallo;
  - puerto `RepositorioConsumoIA` y adaptador Drizzle sobre `consumo_ia_diario`;
  - adaptador `ProveedorGeminiRespuesta`, que reutiliza el cliente oficial, el
    cortacircuitos y el clasificador de errores.
- El módulo **no conoce** `Lead`, `PasoLead`, el guion ni las reglas
  comerciales. El prompt, el mapeo del contexto y el enmascarado de correos y
  teléfonos siguen en `autorespuestas`.
- La IA solo devuelve texto y la señal `derivar_a_humano`. No persiste, no
  envía, no cambia datos, no avanza de paso y no aprueba `listo_pipedrive`. El
  consumidor decide el handoff y conserva el respaldo determinista.
- El presupuesto predeterminado es de 100 000 tokens y 250 solicitudes por día
  (UTC). La reserva de la solicitud es atómica; los tokens reales se suman
  después de la llamada. Si el presupuesto se agota, la IA no se consulta.
- El historial se limita a `IA_HISTORIAL_MENSAJES` (6 por defecto). El módulo
  consumidor debe entregarlo ya minimizado.
- Los archivos genéricos de Gemini (`cliente-genai`, `cortacircuitos`,
  `errores-ia`) se mueven al módulo `ia`; las rutas antiguas quedan como
  reexportaciones mientras se retira el intérprete anterior.

## Consecuencias

- Un solo lugar concentra el cliente de Gemini, el cortacircuitos, el
  presupuesto y la validación de la respuesta.
- El presupuesto es compartido entre servidor y worker, y sobrevive a los
  reinicios.
- El consumo puede exceder el presupuesto en, como máximo, una llamada: los
  tokens de esa llamada se conocen después de realizarla.
- El módulo se puede probar con fakes sin base de datos ni cuota real.
- Requiere la migración de `consumo_ia_diario` antes de activar la nueva
  orquestación; mientras no esté cableado, el bot actual sigue funcionando.

## Etapa B1 — Orquestador de respuestas del bot de leads

- `autorespuestas` aporta el prompt comercial, el contexto minimizado y el
  historial enmascarado; `ia` recibe solo `instrucciones`, `contexto`,
  `historial` y `respuestaRespaldo: null`. El modelo redacta, no reescribe un
  texto determinista.
- `OrquestadorRespuestaLead` ejecuta primero el motor determinista: es la única
  fuente de datos, paso y estado. Después decide, según `IA_MODO`, si consulta a
  `GenerarRespuestaIA`. Ante error, presupuesto agotado o petición de handoff de
  la IA sin detección determinista, devuelve `respuestaIA: null` y se usa el guion.
- El handoff a `en_asesor` lo decide `ProcesarMensajeAutorespuesta` antes del
  orquestador mediante `esSolicitudDeHumano`; es irreversible y no consulta a la
  IA. La señal `derivar_a_humano` del modelo nunca cambia el estado.
- El historial se lee de `RepositorioMensaje.buscarUltimosMensajes`, se limita a
  `IA_HISTORIAL_MENSAJES` y se enmascaran correos y teléfonos. El mensaje actual
  también se enmascara y las variables `nombre` y `correo` no se envían.
- `crearOrquestadorRespuestaLead` compone generador, presupuesto, repositorio de
  mensajes y modo; lo usan `simulador.ts`, `trabajador.ts` y `servidor.ts`. Si la
  IA está desactivada o falta `GEMINI_API_KEY`, devuelve `null` y el bot sigue
  determinista.
- El intérprete conversacional anterior queda como referencia histórica y sus
  pruebas, pero deja de cablearse en producción.
