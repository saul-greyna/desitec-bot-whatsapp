import 'dotenv/config'

import { crearApp } from './app.js'
import { cargarVariablesEntorno, configuracionIA } from './shared/config/variables-entorno.js'
import { crearBaseDeDatosLocal } from './shared/db/cliente-bd-local.js'
import type { BaseDeDatos } from './shared/db/tipos.js'
import { crearRegistrador } from './shared/logging/registrador.js'
import { guionFlujoLead, cuentasWhatsApp } from './shared/db/schema/index.js'
import { GUION_FLUJO_LEAD_INICIAL } from './shared/db/guion-flujo-lead-inicial.js'
import { ResolverCuentaWhatsApp } from './modules/whatsapp/application/use-cases/resolver-cuenta-whatsapp.js'
import { RegistrarMensajeEntrante } from './modules/whatsapp/application/use-cases/registrar-mensaje-entrante.js'
import { EnviarMensajeSaliente } from './modules/whatsapp/application/use-cases/enviar-mensaje-saliente.js'
import { RecibirEventoWhatsApp } from './modules/whatsapp/application/use-cases/recibir-evento-whatsapp.js'
import { RegistrarMensajeSalienteHumano } from './modules/whatsapp/application/use-cases/registrar-mensaje-saliente-humano.js'
import { ProcesarMensajeAutorespuesta } from './modules/autorespuestas/application/use-cases/procesar-mensaje-autorespuesta.js'
import { crearOrquestadorRespuestaLead } from './modules/autorespuestas/infrastructure/ia/crear-orquestador-respuesta-lead.js'
import { RepositorioDrizzleMensaje } from './modules/conversations/infrastructure/repositories/repositorio-drizzle-mensaje.js'
import { RepositorioDrizzleGuionLead } from './modules/autorespuestas/infrastructure/repositories/repositorio-drizzle-guion-lead.js'
import { RepositorioDrizzleLead } from './modules/autorespuestas/infrastructure/repositories/repositorio-drizzle-lead.js'
import { PausadorSeguimientosRespuesta } from './modules/followups/infrastructure/adapters/pausador-seguimientos-respuesta.js'
import { RepositorioDrizzleSeguimientoProgramado } from './modules/followups/infrastructure/repositories/repositorio-drizzle-seguimiento-programado.js'
import { RepositorioDrizzleCuentaWhatsApp } from './modules/whatsapp/infrastructure/repositories/repositorio-drizzle-cuenta-whatsapp.js'
import { RepositorioDrizzleEventoWebhook } from './modules/whatsapp/infrastructure/repositories/repositorio-drizzle-evento-webhook.js'
import { RepositorioDrizzleEstadoMensaje } from './modules/whatsapp/infrastructure/repositories/repositorio-drizzle-estado-mensaje.js'
import { TransaccionDrizzleMensajeEntrante } from './modules/whatsapp/infrastructure/transactions/transaccion-drizzle-mensaje-entrante.js'
import { ProveedorSimuladoMensajes } from './modules/whatsapp/infrastructure/providers/proveedor-simulado-mensajes.js'
import { EnrutadorProveedorMensajes } from './modules/whatsapp/infrastructure/providers/enrutador-proveedor-mensajes.js'
import { ResolverCredencialCuentaEntorno } from './modules/whatsapp/infrastructure/resolvers/resolver-credencial-cuenta-entorno.js'
import { eq } from 'drizzle-orm'

const CODIGO_CUENTA_SIMULADOR = 'simulador'
const ID_NUMERO_TELEFONO_SIMULADOR = 'sim-cuenta-000000000001'
const ID_WA_SIMULADO = '5219999999999'
const NOMBRE_CONTACTO_SIMULADO = 'Cliente Simulado'

function validarCondicionesSeguridad(entorno: ReturnType<typeof cargarVariablesEntorno>): void {
  if (entorno.NODE_ENV !== 'development') {
    throw new Error('El simulador solo puede ejecutarse en NODE_ENV=development')
  }
  if (entorno.WHATSAPP_DRY_RUN !== true) {
    throw new Error('El simulador exige WHATSAPP_DRY_RUN=true')
  }
  if (entorno.WHATSAPP_SEGUIMIENTOS_ACTIVOS) {
    throw new Error('El simulador exige WHATSAPP_SEGUIMIENTOS_ACTIVOS=false')
  }
}

async function sembrarDatos(baseDeDatos: BaseDeDatos): Promise<void> {
  for (const entrada of GUION_FLUJO_LEAD_INICIAL) {
    await baseDeDatos
      .insert(guionFlujoLead)
      .values(entrada)
      .onConflictDoNothing({ target: guionFlujoLead.clave })
  }

  const existente = await baseDeDatos
    .select()
    .from(cuentasWhatsApp)
    .where(eq(cuentasWhatsApp.codigo, CODIGO_CUENTA_SIMULADOR))
    .limit(1)

  if (existente.length === 0) {
    await baseDeDatos.insert(cuentasWhatsApp).values({
      codigo: CODIGO_CUENTA_SIMULADOR,
      nombreComercial: 'Cuenta Simulada',
      idNumeroTelefono: ID_NUMERO_TELEFONO_SIMULADOR,
      telefonoVisible: '+5210000000000',
      tokenAcceso: 'sim-token',
      proveedor: '360dialog',
      credencialRef: null,
      webhookSecretRef: null,
      estaActiva: true,
    })
  } else {
    await baseDeDatos
      .update(cuentasWhatsApp)
      .set({
        nombreComercial: 'Cuenta Simulada',
        idNumeroTelefono: ID_NUMERO_TELEFONO_SIMULADOR,
        telefonoVisible: '+5210000000000',
        tokenAcceso: 'sim-token',
        proveedor: '360dialog',
        estaActiva: true,
        actualizadoEn: new Date(),
      })
      .where(eq(cuentasWhatsApp.codigo, CODIGO_CUENTA_SIMULADOR))
  }
}

async function principal(): Promise<void> {
  // El simulador no usa PostgreSQL externo: el valor por defecto solo satisface
  // la validación compartida de entorno cuando no hay un .env presente.
  const entorno = cargarVariablesEntorno({
    DATABASE_URL: 'postgres://simulador@localhost/simulador',
    ...process.env,
  })
  validarCondicionesSeguridad(entorno)

  const registrador = crearRegistrador(entorno.LOG_LEVEL)
  const { baseDeDatos, cerrar } = await crearBaseDeDatosLocal()

  await sembrarDatos(baseDeDatos)

  const cuentas = new RepositorioDrizzleCuentaWhatsApp(baseDeDatos)
  const eventos = new RepositorioDrizzleEventoWebhook(baseDeDatos)
  const estados = new RepositorioDrizzleEstadoMensaje(baseDeDatos)
  const transaccion = new TransaccionDrizzleMensajeEntrante(baseDeDatos)

  const proveedor = new EnrutadorProveedorMensajes({
    meta: new ProveedorSimuladoMensajes({ registrador }),
    '360dialog': new ProveedorSimuladoMensajes({ registrador }),
  })

  const enviarMensaje = new EnviarMensajeSaliente(
    cuentas,
    transaccion,
    proveedor,
    new ResolverCredencialCuentaEntorno(),
    { ventanaAtencionActiva: entorno.WHATSAPP_VENTANA_ATENCION_ACTIVA },
  )

  const seguimientosProgramados = new RepositorioDrizzleSeguimientoProgramado(baseDeDatos)
  const pausadorSeguimientos = new PausadorSeguimientosRespuesta(seguimientosProgramados)

  const configuracionIa = configuracionIA(entorno)
  const orquestadorRespuesta = crearOrquestadorRespuestaLead({
    configuracion: configuracionIa,
    baseDeDatos,
    mensajes: new RepositorioDrizzleMensaje(baseDeDatos),
    registrador,
  })

  const procesadorAutorespuesta = entorno.WHATSAPP_BOT_ACTIVO
    ? new ProcesarMensajeAutorespuesta(
        new RepositorioDrizzleLead(baseDeDatos),
        new RepositorioDrizzleGuionLead(baseDeDatos),
        enviarMensaje,
        entorno.WHATSAPP_BOT_NUMEROS_PERMITIDOS,
        pausadorSeguimientos,
        registrador,
        undefined,
        orquestadorRespuesta,
      )
    : undefined

  const recibirEvento = new RecibirEventoWhatsApp(
    eventos,
    new ResolverCuentaWhatsApp(cuentas),
    new RegistrarMensajeEntrante(transaccion),
    estados,
    registrador,
    entorno.WHATSAPP_PAUSAR_SEGUIMIENTOS_POR_RESPUESTA ? pausadorSeguimientos : undefined,
    procesadorAutorespuesta,
    new RegistrarMensajeSalienteHumano(transaccion),
  )

  const aplicacion = crearApp({
    registrador,
    bodyLimit: entorno.WEBHOOK_BODY_LIMIT,
    simulador: {
      baseDeDatos,
      recibirEvento,
      codigoCuenta: CODIGO_CUENTA_SIMULADOR,
      idNumeroTelefono: ID_NUMERO_TELEFONO_SIMULADOR,
      telefonoVisible: '+5210000000000',
      idWaSimulado: ID_WA_SIMULADO,
      nombreContacto: NOMBRE_CONTACTO_SIMULADO,
    },
  })

  const puerto = entorno.SIMULADOR_PORT ?? 3001
  await aplicacion.listen({ port: puerto, host: '127.0.0.1' })
  registrador.info(
    {
      puerto,
      baseDeDatos: 'pglite',
      botActivo: entorno.WHATSAPP_BOT_ACTIVO,
      modoRespuestas: orquestadorRespuesta ? configuracionIa.modo : 'reglas',
      modeloIA: orquestadorRespuesta ? configuracionIa.modelo : null,
      iaActiva: configuracionIa.activa,
      iaModo: configuracionIa.modo,
      iaClaveConfigurada: configuracionIa.claveApi !== null,
    },
    'simulador de conversaciones iniciado en localhost',
  )

  const apagar = async (senal: string): Promise<void> => {
    registrador.info({ senal }, 'apagando simulador')
    await aplicacion.close()
    await cerrar()
    process.exit(0)
  }
  process.on('SIGINT', () => {
    void apagar('SIGINT')
  })
  process.on('SIGTERM', () => {
    void apagar('SIGTERM')
  })
}

principal().catch((error) => {
  console.error('No se pudo iniciar el simulador', error)
  process.exit(1)
})
