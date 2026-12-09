---
name: orquestar-con-opencode
description: Usala para cualquier tarea de desarrollo o trabajo que deba ejecutarse en OpenCode con reparto por departamentos (agente direccion) y que solo cuente como completada si un script de aceptacion externo sale con exito. Claude planifica, lanza y verifica; no ejecuta el trabajo.
---

# Orquestar una tarea con OpenCode

Requisitos: OpenCode instalado, API de NVIDIA funcionando y agentes instalados en OpenCode. Sin ello el plugin no funciona.

## Pasos

0. **Control de requisitos (obligatorio).** Ejecuta:
   `powershell -NoProfile -ExecutionPolicy Bypass -File "${CLAUDE_PLUGIN_ROOT}/scripts/gate-opencode.ps1" -Modo sesion`
   El control prueba el modelo ULTRA (timeout 120 s). Si imprime `BLOQUEO`: para e informa al usuario del motivo. Si el motivo es "modelo ultra sin respuesta ahora (cola de NVIDIA)", es transitorio: reintenta en unos minutos; no bajes de modelo. Si el motivo es que los agentes no estan instalados en OpenCode, pide permiso al usuario (el instalador modifica su configuracion de OpenCode) y, con su si, ejecuta `powershell -NoProfile -ExecutionPolicy Bypass -File "${CLAUDE_PLUGIN_ROOT}/scripts/instalar-agentes-opencode.ps1"`.
1. **Claude NO programa ni ejecuta el trabajo.** Claude planifica, redacta el prompt, lanza la tarea, revisa y decide.
2. **Clasificar la tarea.** SIMPLE: un solo proyecto y menos de 3 archivos. COMPUESTA: 2 o mas proyectos, o 3 o mas archivos.
3. **Redactar el prompt** a partir de `${CLAUDE_PLUGIN_ROOT}/templates/prompt-tarea.md`, guardado en `<proyecto>/_tareas-opencode/AAAA-MM-DD_titulo.md`. Debe ser autocontenido: proyecto y ruta, contexto minimo, que hacer, que no tocar, regla de respaldo, comandos de verificacion, criterio de hecho e informe final de maximo 10 lineas. En tareas COMPUESTAS, exige a `direccion` que NO haga el trabajo ella misma: debe repartirlo con subagentes (jefe del departamento que toque, y de ahi a sus ramas) y que valide un departamento distinto del que ejecuta. En tareas SIMPLES, un unico ejecutor mas el script de aceptacion.
4. **Escribir el script de aceptacion ANTES de lanzar.** Parte de `${CLAUDE_PLUGIN_ROOT}/templates/aceptacion-ejemplo.ps1`. Debe aceptar `-Proyecto`, salir con exit 0 solo si todo pasa y usar comprobaciones ejecutables: `Test-Path`, comparacion exacta de texto, tests, build.
5. **Lanzar:**
   `powershell -NoProfile -ExecutionPolicy Bypass -File "${CLAUDE_PLUGIN_ROOT}/scripts/oc-tarea.ps1" -Proyecto <carpeta> -Prompt <prompt.md> -Titulo <titulo> -Respaldar <rutas que se tocaran> -Aceptacion <script.ps1>`
   El modelo por defecto es el ultra de NVIDIA y no se degrada: usa `-Ligera` (modelo ligero) solo si el usuario lo pide expresamente. `-TiempoMax <s>` acota la duracion total (por defecto 1800), `-TiempoSinSalida <s>` (180) mata el hijo si no emite nada y `-Reintentos <n>` (3 intentos, esperas de 20 s y 60 s, mismo modelo) cubre la cola de NVIDIA; agotados, exit 125 (NO COMPLETO, reintenta mas tarde). Las tareas largas se lanzan en segundo plano.
5b. **Ver el progreso (si el entorno tiene terminal integrado).** Por cada tarea lanzada, abre una pestana de terminal propia que muestre el log en vivo (`Get-Content <log> -Wait -Tail 20`), titulada con el nombre de la tarea. Cuando la tarea termine (`salida=` o `ACEPTACION=` en el log), cierra esa pestana.
6. **Solo `ACEPTACION=OK` cuenta como completado.** No te fies del informe de OpenCode. Si falla: prompt de correccion con el error concreto; tras 2 correcciones fallidas, avisa al usuario.
7. **Opcional:** revision independiente del fondo con otros agentes de Claude.
8. **Navegador: no dejar pestanas abiertas.** Cuando una revision o prueba requiera abrir un navegador (preferencia: Brave; si no, el que haya), lleva la cuenta de cada pestana que abres, reutiliza una sola pestana para varias paginas cuando puedas y, al terminar la revision (o si la tarea falla o se cancela), CIERRA todas las pestanas y ventanas que abriste tu (nunca las del usuario). Comprueba al final que no queda ninguna tuya abierta.
9. **Sin bucles.** Solo Claude lanza oc-tarea.ps1. Los agentes de OpenCode reparten con subagentes y NUNCA relanzan oc-tarea.ps1 ni `opencode run`: el script rechaza llamadas anidadas (exit 3) y limita los lanzadores simultaneos (exit 4). Si ves decenas de procesos opencode-cli, para todo y revisa quien los lanza.
10. **Cola y reparto entre modelos.** NVIDIA limita las peticiones POR MODELO (HTTP 429 si hay muchas tareas a la vez con el mismo modelo). El script mantiene una cola de 2 tareas por modelo (`OC_MAX_CONCURRENTES` la cambia, huecos en `scripts/cola/`). Lanza las tareas de 2 en 2. `-Modelo auto` (opcional) usa el primer modelo con hueco: ultra, super-vl, lightning; el modelo por defecto sigue siendo el ultra y no se degrada si el usuario no lo pide. Nota: el control de requisitos (gate) prueba siempre el ultra.
