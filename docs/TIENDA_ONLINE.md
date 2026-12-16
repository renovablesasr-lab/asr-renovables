# Tienda en línea de ASR Renovables: plan del proyecto

Objetivo: que un cliente pueda **contratar su sistema solar desde el celular** y que ASR llegue a la visita con todo adelantado, para acortar el tiempo entre "me interesa" y "ya está funcionando".

Estado hoy: la estructura de datos existe y está **apagada** (switch "Compras y contrataciones en línea" en el panel, Ajustes). Nada de esto se le muestra al cliente todavía.

## Qué se vende en línea y qué no

Un sistema solar no es un producto de carrito: depende del recibo, del techo y del trámite con CFE. Por eso la tienda vende **paquetes con precio de referencia y anticipo**, y el precio final se confirma en la visita técnica.

| Se puede comprar directo | Requiere visita antes del precio final |
|---|---|
| Anticipo para apartar fecha de instalación | Sistema interconectado, híbrido o aislado |
| Visita técnica (hoy sin costo) | Proyectos comerciales e industriales |
| Mantenimiento y limpieza de paneles | Baterías y respaldo |
| Monitoreo, accesorios y equipo suelto | |

## Recorrido del cliente (meta)

1. **Calcula** con su recibo (la calculadora ya existe) y ve el paquete sugerido.
2. **Sube sus datos** desde el celular: foto del recibo de CFE, fotos del techo y del medidor, dirección. Esto es lo que hoy se pide en la visita.
3. **Elige cómo pagar:** de contado, con tarjeta o transferencia, o a crédito.
4. **Aparta** con anticipo y escoge fecha de visita.
5. **Sigue su pedido** con un enlace: confirmado, anticipo pagado, programado, instalado, trámite CFE.

## Cómo reduce el tiempo de instalación

Hoy el sitio promete "máximo 20 días". Los días se van en ir y venir de información, no en la instalación física (uno a pocos días). Con el paso 2, la ingeniería y la lista de material se preparan **antes** de la visita, y el trámite con CFE puede arrancar el mismo día de la firma. La promesa pública no se cambia hasta medir el tiempo real con los primeros pedidos.

## Lo que ya quedó construido (fase 0)

- Tablas `products`, `orders`, `order_items` con sus permisos: el público solo lee productos activos; pedidos y partidas solo los ve un admin.
- `orders` ya tiene forma de pago, estado, anticipo, fechas de visita e instalación, y los campos `pasarela` y `pasarela_ref` para la referencia del cobro.
- `leads.forma_pago` (contado o crédito) y la opción "Me interesa pagar a crédito" en el formulario, con su switch.
- Módulos con switch en el panel, bitácora de cambios y freno a envíos en masa.
- Pruebas automáticas y revisión móvil para no romper lo que ya funciona.

## Fases

| Fase | Entrega | Depende de |
|---|---|---|
| 1. Catálogo | Pantalla en el panel para dar de alta paquetes y precios. Página pública de paquetes (sin cobro), con botón "Lo quiero" que crea el contacto con el paquete elegido. | Lista de paquetes y precios de ASR |
| 2. Pre-instalación | Subida de recibo y fotos desde el celular (Supabase Storage, privado). El panel muestra los archivos junto al contacto. | Aviso de privacidad actualizado |
| 3. Pedidos | El panel convierte un contacto en pedido, con partidas, total, anticipo y estados. Enlace de seguimiento para el cliente. | Fases 1 y 2 |
| 4. Cobro en línea | Anticipo con tarjeta o transferencia. El cobro se confirma en el servidor (función de Supabase que recibe el aviso de la pasarela), nunca desde el navegador. | Cuenta de la pasarela a nombre de ASR |
| 5. Crédito | Solicitud de financiamiento desde el pedido y seguimiento de su estado. | Convenio con el programa de crédito |
| 6. Factura y posventa | CFDI del anticipo y de la venta, recordatorios de mantenimiento, reseña automática al terminar. | Fase 4 |

Cada fase es un PR independiente que se puede prender y apagar con su switch.

## Decisiones pendientes de ASR

1. **Pasarela de pago.** Opciones comunes en México: Mercado Pago, Stripe, Conekta, Clip. Hay que comparar comisión, meses sin intereses y tiempo de depósito antes de elegir.
2. **Programa de crédito.** Confirmar con cuál trabaja ASR (por ejemplo, un financiamiento que se pague en el recibo de CFE) y sus requisitos. Mientras no haya convenio, el sitio solo registra el interés.
3. **Paquetes y precios** de referencia, y cuánto es el anticipo.
4. **Política de cancelación y devolución del anticipo**, obligatoria para vender en línea (PROFECO).
5. **Facturación:** quién emite el CFDI y con qué datos.

## Reglas de seguridad para todo lo que siga

- El navegador nunca decide un precio ni marca un pago: eso lo hace el servidor.
- Ninguna llave secreta (pasarela, servicio de Supabase) va en este repositorio, que es público.
- No se guardan datos de tarjetas: los maneja la pasarela.
- Recibos, fotos y direcciones son datos personales: almacenamiento privado, solo admins, y plazo de borrado definido.
- Todo cambio de la base va con su migración en `supabase/migrations/` y su prueba de permisos.
