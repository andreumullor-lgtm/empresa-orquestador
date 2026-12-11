# empresa-orquestador (Claude Code + OpenCode + NVIDIA)

## Qué es

Un orquestador para Claude Code. Tú das tareas a Claude (con el modelo que uses); Claude **no las ejecuta**: redacta un prompt autocontenido y un script de aceptación, y lanza el trabajo en **OpenCode** con el modelo grande de NVIDIA (`nvidia/nvidia/nemotron-3-ultra-550b-a55b`). Dentro de OpenCode, el agente `direccion` segmenta la tarea y la reparte entre departamentos (desarrollo, comités, etc.). Al terminar, Claude verifica **fuera de OpenCode** con el script de aceptación: solo `ACEPTACION=OK` cuenta como completado.

Los 322 agentes (39 propios + 283 de catálogo) viajan dentro del plugin como carga útil para OpenCode (`opencode/agents/`). **No se cargan en Claude Code**, así que no consumen contexto allí.

## Requisitos obligatorios

Sin esto el plugin no funciona: el control de arranque bloquea la skill y `oc-tarea.ps1` se niega a lanzar.

- **OpenCode instalado.**
- **API de NVIDIA funcionando con tu clave** (por ejemplo la variable `NVIDIA_API_KEY` o el método de credenciales de OpenCode). No se incluye ninguna clave.
- **Agentes instalados en OpenCode** con `scripts/instalar-agentes-opencode.ps1` (ver abajo).
- Windows y PowerShell 5.1 o superior.

## Instalación en Claude Code

```powershell
claude plugin marketplace add andreumullor-lgtm/empresa-orquestador   # o una ruta local
claude plugin install empresa-orquestador@empresa-orquestador
```

## Instalar los agentes en OpenCode

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/instalar-agentes-opencode.ps1 [-Destino <dir>] [-SinCatalogo] [-Simular]
```

**Este script MODIFICA la configuración de OpenCode** (copia los agentes a `<config>\agents\`; la config por defecto es `OPENCODE_CONFIG_DIR` o `~/.config/opencode`). Claude debe pedirte permiso antes de ejecutarlo. Si un agente ya existe con contenido distinto, lo respalda antes en `<config>\_respaldo-borrados\<fecha>\agents\`; `opencode.json` solo se copia si no existe, nunca se pisa. `-SinCatalogo` instala solo el núcleo (39) y `-Simular` no escribe nada.

## El flujo

1. Instalas el plugin (requiere OpenCode y NVIDIA operativos).
2. Mandas tareas a Claude.
3. Claude redacta el prompt (`templates/prompt-tarea.md`) y el script de aceptación (`templates/aceptacion-ejemplo.ps1`) y los lanza con `scripts/oc-tarea.ps1` (modelo ultra por defecto; `-TiempoMax <s>`, por defecto 1800 en total, mata el proceso hijo y su árbol y sale con 124; `-TiempoSinSalida <s>`, por defecto 180, mata el hijo si pasa ese tiempo sin ninguna salida; `-Reintentos <n>`, por defecto 3 intentos, reintenta con el MISMO modelo esperando 20 s y 60 s solo si no hubo salida del agente, y agotados sale con 125 sin cambiar de modelo; `-Ligera` usa el modelo ligero y solo debe usarse si el usuario lo pide expresamente).
4. `direccion` reparte entre departamentos según el contexto.
5. Claude verifica con el script de aceptación: solo `ACEPTACION=OK` cuenta.

Reparto: tarea **simple** = un proyecto y menos de 3 archivos (un único ejecutor más script); **compuesta** = 2 o más proyectos o 3 o más archivos (Dirección reparte con subagentes: jefe del departamento, ramas, y valida un departamento distinto). Los `comite-*` son de **consulta**: debaten y votan, no ejecutan. Los `council-*` no están incluidos (ver `EXCLUIDOS.md`).

El registro de cada tarea va a `scripts/registros/` o, si no es escribible (la caché del plugin puede ser de solo lectura), a `%LOCALAPPDATA%\empresa-orquestador\registros`; también se puede fijar con `-Registros <ruta>`.

## Modelos y límites (v0.2.4)

Cadena de fallback (orden): `nvidia/nvidia/nemotron-3-ultra-550b-a55b` → `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b` → `nvidia/stepfun-ai/step-5-preview` → `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` → `opencode/deepseek-v4.1-flash-free` → `opencode/nemotron-3.5-super-vl-free` → `opencode/big-pickle`.

Límites medidos (2026-12-11): ultra y lightning, máx. 4 peticiones simultáneas; mantener cada modelo por debajo de 20 peticiones/min.

Reparto por agente (según posición en la cadena):
- `OC_M_PESADO` = modelo actual de la cadena
- `OC_M_MEDIO` = modelo en índice max(2, índice_actual) → step-5 por defecto
- `OC_M_PRUEBAS` = modelo en índice max(1, índice_actual) → super-vl por defecto

El script detecta errores recuperables (429, 401, 500-504 con contexto; rate limit, quota, timeout, overloaded, ECONNRESET) en las **últimas 40 líneas** del registro para evitar falsos positivos.

Simulaciones para pruebas: `OC_TAREA_SIMULAR_FALLO` (lista de modelos a simular fallo HTTP 429) y `OC_TAREA_SIMULAR_REINTENTOS`.

`-Modelo auto` usa el primer modelo NVIDIA con hueco libre en la cola (ultra, super-vl, step-5, lightning).

## Limitaciones honestas

- Control **blando**: un plugin no puede impedir su instalación y se pueden desactivar los hooks; el lanzador `oc-tarea.ps1` sí se niega a funcionar sin los requisitos.
- Solo Windows/PowerShell.
- El reparto Dirección -> departamentos se ha probado con una tarea compuesta pequeña (dos proyectos; el registro mostró llamadas a jefe-d05, jefe-d11 y jefe-d08), no con tareas grandes.
- Al matar el proceso hijo por silencio, la sesión ya enviada a OpenCode puede seguir ejecutándose en segundo plano (se observó que un hijo matado a 1 s terminó igualmente su trabajo). Un reintento puede por tanto duplicar acciones: redacta tareas idempotentes.
- El control de arranque prueba el modelo **ultra** (llamada mínima, timeout 120 s). La capa gratuita de NVIDIA encola peticiones y el ultra a veces tarda minutos en responder: pueden darse fallos transitorios del control ("modelo ultra sin respuesta ahora (cola de NVIDIA)"; el fallo se recuerda 2 min). El lanzador reintenta con el mismo modelo y nunca baja de modelo; solo `-Ligera` lo cambia y solo si el usuario lo pide. No se puede garantizar la disponibilidad de la capa gratuita de NVIDIA.
- Solo se comprueba que un modelo `nvidia/*` responde, no que sea gratuito (depende de tu cuenta).
- El coste de contexto de los 322 agentes ya no aplica en Claude, porque no se cargan allí.

## Licencia (resumen)

MIT. El catálogo deriva en gran parte de [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) (MIT); ver `THIRD-PARTY-NOTICES.md` en la raíz del repositorio y `opencode/agents/catalogo/LICENSE-agency-agents.txt`.
## Estructura del repositorio

- `.claude-plugin/marketplace.json`: marketplace `empresa-orquestador` con un único plugin.
- `plugins/empresa-orquestador/`: el plugin (skill, hook de control, scripts, plantillas y agentes de OpenCode). Nada referencia rutas fuera de esta carpeta.
- `docs/estructura.md`: mapa Dirección > jefes > ramas > agentes.
- `tools/`: `aceptacion-plugin.ps1` (comprobaciones del repositorio; exit 0 solo si todo pasa), `prueba-gate.ps1`, `convertir-agentes.mjs`.

## Mantenimiento

Los agentes de `plugins/empresa-orquestador/opencode/agents/` se editan directamente. `tools/convertir-agentes.mjs` normaliza el frontmatter (name, description, mode) de un directorio de agentes; el paso de limpieza de datos privados del autor no se publica. Antes de aceptar cambios, ejecuta `powershell -NoProfile -ExecutionPolicy Bypass -File tools/aceptacion-plugin.ps1` (debe dar `ACEPTACION=OK`).

Nota: `convertir-agentes.mjs` viene de la versión previa del repositorio; sus rutas por defecto apuntan a ese diseño y habrá que adaptarlas (la salida de agentes ahora va a `plugins/empresa-orquestador/opencode/agents/{nucleo,catalogo}`).

Avisos y terceros: ver `THIRD-PARTY-NOTICES.md` y `EXCLUIDOS.md`. Licencia MIT (`LICENSE`).