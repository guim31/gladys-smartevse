# SmartEVSE

Siga y controle un cargador libre **SmartEVSE v3** desde Gladys, en local, mediante su **API
REST**: modo de carga, coche enchufado, estado de la carga, corriente ofrecida, potencia, corriente
por fase, energía de la sesión y contador de energía (con un contador del cargador), temperatura y
errores; cambiar de modo (Apagado, Normal, Solar, Inteligente, Pausa) y forzar la corriente de
carga.

> **Desarrollada sin el hardware: sus comentarios son bienvenidos.** La integración sigue el código
> del propio firmware (`/settings` de SmartEVSE 3.x) y se probó contra un SmartEVSE simulado, no uno
> real. Indique lo que funciona y lo que no en el
> [repositorio de GitHub](https://github.com/guim31/gladys-smartevse/issues).

## Requisitos

- Un **SmartEVSE v3** (Stegen Electronics o montado por usted) con firmware **3.x**, el
  [firmware de la comunidad](https://github.com/dingo35/SmartEVSE-3.5) o
  [el de Stegen](https://github.com/SmartEVSE/SmartEVSE-3). Se recomienda la versión 3.6 o
  posterior.
- El SmartEVSE en la misma red local que Gladys (Wi-Fi o Ethernet), con una **dirección IP fija**
  (reserva DHCP en su router). Su página web, `http://<dirección>/`, debe abrirse desde otro
  ordenador.
- Para los modos **Inteligente** y **Solar**, un **contador de red** configurado en el SmartEVSE
  (en su menú). Para la potencia y las energías, un **contador del cargador** (EV meter).
- Ni cuenta ni nube: la API REST del SmartEVSE no tiene contraseña.

## Configuración

En Gladys, abra **Integraciones → SmartEVSE → Configuración**:

| Campo                                  | Qué introducir                                                     |
| -------------------------------------- | ------------------------------------------------------------------ |
| Dirección IP del SmartEVSE             | la dirección fija del SmartEVSE, p. ej. `192.0.2.30`               |
| Intervalo de actualización             | 10, 15, 30 o 60 segundos                                           |
| Idioma de los nombres de las funciones | nombres de las funciones de un dispositivo nuevo, y de los estados |

Un puerto distinto de 80 va tras la dirección (`192.0.2.30:8080`). Guarde y use **Probar la
conexión**: muestra el número de serie y el firmware del SmartEVSE. Después añada el SmartEVSE
desde la pestaña **Descubrimiento**.

## Actualización

La integración lee `GET /settings` cada 10 segundos por defecto: una pequeña petición al servidor
web del SmartEVSE. Solo los valores que cambian se envían a Gladys, además de todos los valores cada
6 horas. Cuando el SmartEVSE deja de responder, el dispositivo pone **En línea** a 0, el estado
**No responde**, y la página de configuración explica por qué; una línea en los registros al primer
fallo, otra al volver.

## El dispositivo cargador

| Función                                           | Tipo en Gladys                                |
| ------------------------------------------------- | --------------------------------------------- |
| Modo (orden)                                      | texto: lista de opciones                      |
| Estado de carga (cargando, en pausa, conectado…)  | estación de carga: estado de la carga         |
| Estado del conector (disponible, ocupado, fallo…) | estación de carga: estado del conector        |
| Coche enchufado                                   | vehículo eléctrico: enchufado                 |
| Corriente ofrecida                                | vehículo eléctrico: corriente de carga (A)    |
| Corriente forzada (orden)                         | vehículo eléctrico: corriente objetivo (A)    |
| Potencia de carga ¹                               | potencia (W)                                  |
| Corriente L1, L2, L3 ¹                            | corriente (A)                                 |
| Energía de la sesión ¹                            | vehículo eléctrico: energía de la carga (kWh) |
| Contador de energía ¹                             | índice de energía (kWh): panel de energía     |
| Temperatura del cargador                          | temperatura del dispositivo (°C)              |
| Estado, Error                                     | texto                                         |
| En línea                                          | entrada binaria                               |

¹ Solo con un contador del cargador configurado en el SmartEVSE: sin él, el firmware devuelve
ceros y estas funciones no se crean. El contador de energía aparece en cuanto el contador ha dado
su índice: pulse **Actualizar** en la pestaña Descubrimiento para añadir una función aparecida después del dispositivo.

La corriente ofrecida es la que el SmartEVSE ofrece al coche (su señal piloto), la fije quien la
fije: el modo, el reparto de potencia o la corriente forzada. El dispositivo se basa en el número de
serie del SmartEVSE: cambiar su dirección IP conserva el dispositivo, su historial y sus escenas.

## Modos y corriente forzada

- **Apagado**: sin carga. **Pausa**: carga en pausa (firmware reciente).
- **Normal**: carga a la corriente máxima configurada en el SmartEVSE.
- **Inteligente**: sigue el contador de red para mantener la casa bajo su límite.
- **Solar**: carga solo con el excedente solar. Inteligente y Solar necesitan un contador de red:
  sin él, el SmartEVSE los ignora y Gladys muestra un error.

La **corriente forzada** impone la corriente de carga, entre las corrientes mínima y máxima del
SmartEVSE (6 a 16 A por defecto); **0** devuelve el control al modo. El firmware solo la acepta en
**Normal** e **Inteligente**, la borra al pasar a Solar y la rechaza en un nodo del reparto de
potencia (ajústela en el maestro). Cada orden se vuelve a leer: cuando el SmartEVSE mantiene su
valor anterior, Gladys muestra la orden en rojo.

Pasar a Normal, Inteligente o Solar también desbloquea un SmartEVSE bloqueado por su lector RFID
(lo hace el firmware): evite el widget en un panel compartido con invitados si eso importa.

## Widget

El widget **SmartEVSE** muestra la potencia y la energía de la sesión (la corriente ofrecida sin
contador del cargador), el estado, el coche, el modo, una corriente forzada y un error; con un botón
por cada otro modo (Apagado pide confirmación) y, en Normal e Inteligente, un botón **Corriente**
que pide los amperios (0 = automática). Dos ajustes ocultan los botones de modo y el botón de
corriente. El botón de corriente necesita Gladys 5.2.

## Disparadores de escena

- **SmartEVSE: coche enchufado**.
- **SmartEVSE: coche desenchufado**, con la energía de la sesión (kWh, con un contador del
  cargador).
- **SmartEVSE: carga terminada**: el coche dejó de consumir por sí mismo (batería llena, o límite
  configurado en el coche), una vez por conexión. Una carga que el SmartEVSE detiene (Apagado,
  Pausa, poco sol, error) no lo dispara.

Cada uno da el nombre del cargador y filtra por dispositivo. Ninguno se dispara en la primera
lectura tras un arranque de la integración.

## Acción de escena

**Ajustar el modo del SmartEVSE**: Apagado, Normal, Solar, Inteligente o Pausa. La corriente
forzada no necesita acción propia: es una función del dispositivo, que ajusta la acción **Controlar
un dispositivo** de Gladys.

## Ejemplos de escenas

- Cada día a las 22:00 (horas valle), **Ajustar el modo del SmartEVSE → Normal**; a las 6:00, **→
  Solar**.
- **SmartEVSE: carga terminada** → enviar un mensaje con la energía cargada.
- Cuando la potencia de la casa supera un umbral, controlar el dispositivo: **Corriente forzada → 6
  A**.

## Solución de problemas

- **«sin respuesta»**: compruebe la dirección IP y que la página web del SmartEVSE se abra desde
  otro ordenador. Gladys debe alcanzar la red del SmartEVSE (sin red de invitados ni VLAN aislada).
- **«no como un SmartEVSE v3»**: otro dispositivo responde en esta dirección, o un firmware muy
  antiguo: actualice el SmartEVSE.
- **«no da su número de serie»**: un firmware antiguo con un prefijo MQTT personalizado; actualice
  el SmartEVSE.
- **Inteligente o Solar rechazado**: configure primero un contador de red en el SmartEVSE.
- **Corriente forzada rechazada**: pase a Normal o Inteligente; en un nodo del reparto de potencia,
  use el maestro.
- Para más detalle, ponga el nivel de registro de la integración en `debug` (`LOG_LEVEL=debug`).

## Límites

- Un SmartEVSE por integración. En un grupo de reparto de potencia, añada el maestro (los nodos lo
  siguen).
- Ni carga diferida, ni colores, ni RFID, ni ajustes OCPP: la integración cubre el uso diario.
- La conmutación de fases (contactor C2) y los ajustes solares siguen en el SmartEVSE.
- Desarrollada sin el hardware, a partir del código del firmware y de un SmartEVSE simulado.
- Sin relación con Stegen Electronics ni con el proyecto SmartEVSE.
